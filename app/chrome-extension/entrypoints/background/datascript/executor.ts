/**
 * DataScript Executor — Execute DataScript code in browser tabs via CDP.
 *
 * Uses Chrome DevTools Protocol (Runtime.evaluate) to run user scripts
 * in the page context. This bypasses CSP restrictions and has full access
 * to the page's cookies, DOM, and JavaScript objects.
 *
 * Reuses the existing cdpSessionManager from the project.
 */
import { cdpSessionManager } from '@/utils/cdp-session-manager';
import { findByName, getDataScript, updateDataScript } from './store';
import { findMatchingTab, deriveUrlFromPatterns, waitForTabLoad } from './tab-finder';

const CDP_SESSION_KEY = 'datascript';
const LOG_PREFIX = '[DataScript]';

interface ExecuteResult {
  success: boolean;
  data?: any;
  error?: string;
  metrics?: {
    elapsedMs: number;
    tabId: number;
    tabUrl?: string;
  };
}

/**
 * Build the JavaScript expression that will be evaluated via CDP Runtime.evaluate.
 *
 * The wrapper provides utility functions to the user script:
 * - args: input arguments from the LLM
 * - fetchInBrowser(url, opts): fetch with credentials (auto-sends cookies)
 * - getDOM(selector): querySelector shortcut
 * - getDOMAll(selector): querySelectorAll shortcut
 * - getCookie(name): get a specific cookie value
 * - sleep(ms): async delay
 */
function buildExpression(scriptCode: string, inputArgs: Record<string, any>): string {
  return `(async () => {
  try {
    // === DataScript Runtime Utilities ===
    const args = ${JSON.stringify(inputArgs)};

    const fetchInBrowser = (url, opts = {}) =>
      fetch(url, { ...opts, credentials: 'include' });

    const getDOM = (selector) => document.querySelector(selector);
    const getDOMAll = (selector) => [...document.querySelectorAll(selector)];

    const getCookie = (name) => {
      const match = document.cookie.match(new RegExp('(^| )' + name + '=([^;]+)'));
      return match ? decodeURIComponent(match[2]) : null;
    };

    const sleep = (ms) => new Promise(r => setTimeout(r, ms));

    // === Execute User Script ===
    ${scriptCode}

  } catch (__err) {
    return { __datascript_error: true, message: String(__err && __err.message || __err), stack: String(__err && __err.stack || '') };
  }
})()`;
}

/**
 * Execute a DataScript by its MCP tool name.
 * This is the main entry point called from native-host message handler.
 */
export async function executeDataScriptByName(
  scriptName: string,
  inputArgs: Record<string, any> = {},
): Promise<ExecuteResult> {
  const ds = await findByName(scriptName);
  if (!ds) {
    return { success: false, error: `DataScript "${scriptName}" not found` };
  }
  if (!ds.enabled) {
    return { success: false, error: `DataScript "${scriptName}" is disabled` };
  }
  return executeDataScriptById(ds.id, inputArgs);
}

/**
 * Execute a DataScript by its ID.
 */
export async function executeDataScriptById(
  id: string,
  inputArgs: Record<string, any> = {},
): Promise<ExecuteResult> {
  const ds = await getDataScript(id);
  if (!ds) {
    return { success: false, error: `DataScript not found: ${id}` };
  }
  if (!ds.enabled) {
    return { success: false, error: `DataScript "${ds.name}" is disabled` };
  }

  const startTime = performance.now();
  let attempt = 0;
  const maxAttempts = 1 + (ds.retryCount || 0);

  while (attempt < maxAttempts) {
    attempt++;
    const result = await doExecute(
      ds.id,
      ds.script,
      ds.matches,
      ds.excludes,
      inputArgs,
      ds.timeout,
    );

    if (result.success || attempt >= maxAttempts) {
      // Update execution stats
      try {
        await updateDataScript(ds.id, {
          lastExecutedAt: Date.now(),
          executeCount: (ds.executeCount || 0) + 1,
          lastError: result.success ? undefined : result.error,
        });
      } catch {
        // Best-effort stats update
      }

      result.metrics = {
        ...result.metrics,
        elapsedMs: Math.round(performance.now() - startTime),
      };
      return result;
    }

    console.warn(
      `${LOG_PREFIX} Attempt ${attempt}/${maxAttempts} failed for "${ds.name}", retrying...`,
    );
    await new Promise((r) => setTimeout(r, 1000)); // 1s delay between retries
  }

  // Should not reach here
  return { success: false, error: 'Unexpected: all attempts exhausted' };
}

/**
 * Core execution logic: find tab → CDP evaluate → return result.
 */
async function doExecute(
  id: string,
  scriptCode: string,
  matches: string[],
  excludes: string[],
  inputArgs: Record<string, any>,
  timeoutMs: number,
): Promise<ExecuteResult> {
  // 1. Find a matching open tab
  let tabId = await findMatchingTab(matches, excludes);
  let tabUrl: string | undefined;

  if (!tabId) {
    // Auto-open a tab in background
    const url = deriveUrlFromPatterns(matches);
    if (!url) {
      return {
        success: false,
        error: `No matching tab open and cannot derive URL from patterns: ${matches.join(', ')}. Please open the target website first.`,
      };
    }

    console.log(`${LOG_PREFIX} No matching tab found, auto-opening: ${url}`);
    try {
      const tab = await chrome.tabs.create({ url, active: false });
      tabId = tab.id!;
      await waitForTabLoad(tabId, 20000);
      tabUrl = url;
    } catch (e) {
      return {
        success: false,
        error: `Failed to auto-open tab: ${e instanceof Error ? e.message : String(e)}`,
      };
    }
  } else {
    // Get the URL of the existing tab
    try {
      const tab = await chrome.tabs.get(tabId);
      tabUrl = tab.url;
    } catch {
      // Ignore
    }
  }

  // 2. Execute via CDP Runtime.evaluate
  const expression = buildExpression(scriptCode, inputArgs);

  try {
    const result = await cdpSessionManager.withSession(tabId, CDP_SESSION_KEY, async () => {
      return await withTimeout(
        cdpSessionManager.sendCommand(tabId!, 'Runtime.evaluate', {
          expression,
          returnByValue: true,
          awaitPromise: true,
          // CDP built-in timeout
          timeout: timeoutMs,
        }),
        timeoutMs + 2000, // outer timeout slightly longer
      );
    });

    // Check for CDP-level exceptions
    if (result?.exceptionDetails) {
      const errMsg =
        result.exceptionDetails.exception?.description ||
        result.exceptionDetails.text ||
        'Script execution failed';
      return {
        success: false,
        error: errMsg,
        metrics: { tabId, tabUrl, elapsedMs: 0 },
      };
    }

    // Check for user-script-level errors
    const value = result?.result?.value;
    if (value && typeof value === 'object' && value.__datascript_error) {
      return {
        success: false,
        error: value.message || 'Script returned an error',
        metrics: { tabId, tabUrl, elapsedMs: 0 },
      };
    }

    return {
      success: true,
      data: value,
      metrics: { tabId, tabUrl, elapsedMs: 0 },
    };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);

    // If CDP debugger conflict, try fallback via chrome.scripting.executeScript in MAIN world
    if (/debugger.*attached|already attached/i.test(message)) {
      console.warn(`${LOG_PREFIX} CDP debugger conflict, trying scripting fallback...`);
      return executeViaScripting(tabId, scriptCode, inputArgs, tabUrl);
    }

    return {
      success: false,
      error: `CDP execution failed: ${message}`,
      metrics: { tabId, tabUrl, elapsedMs: 0 },
    };
  }
}

/**
 * Fallback execution using chrome.scripting.executeScript when CDP is unavailable.
 * Runs in MAIN world for full page context access.
 */
async function executeViaScripting(
  tabId: number,
  scriptCode: string,
  inputArgs: Record<string, any>,
  tabUrl?: string,
): Promise<ExecuteResult> {
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId },
      world: 'MAIN' as any,
      func: async (code: string, args: any) => {
        try {
          const fetchInBrowser = (url: string, opts: any = {}) =>
            fetch(url, { ...opts, credentials: 'include' });
          const getDOM = (sel: string) => document.querySelector(sel);
          const getDOMAll = (sel: string) => [...document.querySelectorAll(sel)];
          const getCookie = (name: string) => {
            const match = document.cookie.match(new RegExp('(^| )' + name + '=([^;]+)'));
            return match ? decodeURIComponent(match[2]) : null;
          };
          const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

          const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
          const fn = new AsyncFunction(
            'args',
            'fetchInBrowser',
            'getDOM',
            'getDOMAll',
            'getCookie',
            'sleep',
            code,
          );
          return await fn(args, fetchInBrowser, getDOM, getDOMAll, getCookie, sleep);
        } catch (e: any) {
          return { __datascript_error: true, message: String(e?.message || e) };
        }
      },
      args: [scriptCode, inputArgs],
    });

    const value = results?.[0]?.result;
    if (value && typeof value === 'object' && (value as any).__datascript_error) {
      return {
        success: false,
        error: (value as any).message,
        metrics: { tabId, tabUrl, elapsedMs: 0 },
      };
    }

    return {
      success: true,
      data: value,
      metrics: { tabId, tabUrl, elapsedMs: 0 },
    };
  } catch (e) {
    return {
      success: false,
      error: `Scripting fallback failed: ${e instanceof Error ? e.message : String(e)}`,
      metrics: { tabId, tabUrl, elapsedMs: 0 },
    };
  }
}

/**
 * Promise timeout wrapper.
 */
function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`Execution timed out after ${timeoutMs}ms`)),
      timeoutMs,
    );
    promise
      .then(resolve)
      .catch(reject)
      .finally(() => clearTimeout(timer));
  });
}
