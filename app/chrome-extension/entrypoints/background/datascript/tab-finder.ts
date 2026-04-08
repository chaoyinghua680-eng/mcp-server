/**
 * DataScript Tab Finder — Locate an already-open browser tab
 * that matches the DataScript's URL patterns.
 */

/**
 * Simple URL match using Chrome match patterns subset.
 * Supports patterns like: *://*.example.com/*
 */
function matchUrl(patterns: string[], url: string): boolean {
  try {
    const u = new URL(url);
    for (const p of patterns) {
      if (p === '<all_urls>') return true;
      const m = p.match(/^(\*|https?):\/\/([^/]+)\/(.*)$/);
      if (!m) continue;
      const proto = m[1];
      const host = m[2];
      const path = m[3];
      // Protocol check
      if (proto !== '*' && proto !== u.protocol.replace(':', '')) continue;
      // Host wildcard
      const hostRegex = new RegExp(
        '^' +
          host
            .split('.')
            .map((h) => (h === '*' ? '[^.]+' : h.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')))
            .join('\\.') +
          '$',
      );
      if (!hostRegex.test(u.hostname)) continue;
      // Path wildcard
      const pathRegex = new RegExp(
        '^' + path.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$',
      );
      const testPath = (u.pathname + (u.search || '') + (u.hash || '')).replace(/^\//, '');
      if (pathRegex.test(testPath)) return true;
    }
  } catch {
    return false;
  }
  return false;
}

/**
 * Find the first open tab that matches any of the given URL patterns.
 * Returns the tab ID, or null if no matching tab is found.
 */
export async function findMatchingTab(
  matches: string[],
  excludes: string[] = [],
): Promise<number | null> {
  const allTabs = await chrome.tabs.query({});

  for (const tab of allTabs) {
    if (!tab.id || !tab.url) continue;
    // Skip chrome:// and extension pages
    if (tab.url.startsWith('chrome://') || tab.url.startsWith('chrome-extension://')) continue;

    if (matchUrl(matches, tab.url) && !matchUrl(excludes, tab.url)) {
      return tab.id;
    }
  }
  return null;
}

/**
 * Derive a navigable URL from match patterns.
 * Strips wildcard characters to form a valid URL for auto-opening.
 */
export function deriveUrlFromPatterns(matches: string[]): string | null {
  if (!matches || matches.length === 0) return null;
  const pattern = matches[0];
  if (pattern === '<all_urls>') return null;

  // Replace protocol wildcard with https
  let url = pattern.replace(/^\*:\/\//, 'https://');
  // Replace host wildcards: *. -> www.
  url = url.replace(/\*\./g, 'www.');
  // Remove path wildcards
  url = url.replace(/\*/g, '');
  // Ensure url ends reasonably
  if (!url.endsWith('/')) url += '/';

  try {
    new URL(url); // validate
    return url;
  } catch {
    return null;
  }
}

/**
 * Wait for a tab to finish loading.
 */
export function waitForTabLoad(tabId: number, timeoutMs = 15000): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(listener);
      reject(new Error(`Tab ${tabId} load timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    const listener = (updatedTabId: number, changeInfo: chrome.tabs.TabChangeInfo) => {
      if (updatedTabId === tabId && changeInfo.status === 'complete') {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(listener);
        // Small delay to let page JS initialize
        setTimeout(resolve, 500);
      }
    };
    chrome.tabs.onUpdated.addListener(listener);
  });
}
