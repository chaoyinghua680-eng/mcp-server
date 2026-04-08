/**
 * DataScript Management Tool — Handles CRUD operations for DataScripts.
 * Registered as an MCP tool `datascript_manage` that LLMs/users can call.
 */
import { createErrorResponse, ToolResult } from '@/common/tool-handler';
import { BaseBrowserToolExecutor } from './base-browser';
import { TOOL_NAMES } from 'chrome-mcp-shared';
import {
  createDataScript,
  listDataScripts,
  getDataScript,
  updateDataScript,
  deleteDataScript,
  type CreateDataScriptArgs,
} from '../datascript/store';
import { executeDataScriptById } from '../datascript/executor';
import { notifyDataScriptsChanged } from '../native-host';

type ManageAction = 'create' | 'list' | 'get' | 'update' | 'delete' | 'test';

interface ManageParams {
  action: ManageAction;
  args?: any;
}

class DataScriptManageTool extends BaseBrowserToolExecutor {
  name = TOOL_NAMES.DATASCRIPT.MANAGE;

  async execute(params: ManageParams): Promise<ToolResult> {
    try {
      const { action } = params;
      const args = params.args || {};

      switch (action) {
        case 'create':
          return await this.handleCreate(args);
        case 'list':
          return await this.handleList();
        case 'get':
          return await this.handleGet(args);
        case 'update':
          return await this.handleUpdate(args);
        case 'delete':
          return await this.handleDelete(args);
        case 'test':
          return await this.handleTest(args);
        default:
          return createErrorResponse(`Unknown action: ${String(action)}`);
      }
    } catch (error) {
      console.error('[DataScriptManage] Error:', error);
      return createErrorResponse(
        `DataScript management error: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private async handleCreate(args: any): Promise<ToolResult> {
    if (!args.name) return createErrorResponse('Field "name" is required');
    if (!args.description) return createErrorResponse('Field "description" is required');
    if (!args.script) return createErrorResponse('Field "script" is required');
    if (!args.matches || !Array.isArray(args.matches) || args.matches.length === 0) {
      return createErrorResponse('Field "matches" is required (array of URL patterns)');
    }

    const createArgs: CreateDataScriptArgs = {
      name: args.name,
      description: args.description,
      script: args.script,
      matches: args.matches,
      excludes: args.excludes,
      inputSchema: args.inputSchema,
      outputDescription: args.outputDescription,
      timeout: args.timeout,
      retryCount: args.retryCount,
    };

    const ds = await createDataScript(createArgs);
    notifyDataScriptsChanged();

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            ok: true,
            message: `DataScript "${ds.name}" created successfully. It is now available as an independent MCP tool. Clients may need to refresh tool list.`,
            datascript: {
              id: ds.id,
              name: ds.name,
              description: ds.description,
              matches: ds.matches,
              enabled: ds.enabled,
            },
          }),
        },
      ],
      isError: false,
    };
  }

  private async handleList(): Promise<ToolResult> {
    const items = await listDataScripts();
    const summary = items.map((ds) => ({
      id: ds.id,
      name: ds.name,
      description: ds.description,
      matches: ds.matches,
      enabled: ds.enabled,
      executeCount: ds.executeCount,
      lastExecutedAt: ds.lastExecutedAt || null,
      lastError: ds.lastError || null,
    }));

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify({ ok: true, count: items.length, items: summary }),
        },
      ],
      isError: false,
    };
  }

  private async handleGet(args: any): Promise<ToolResult> {
    if (!args.id) return createErrorResponse('Field "id" is required');
    const ds = await getDataScript(args.id);
    if (!ds) return createErrorResponse(`DataScript not found: ${args.id}`);

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify({ ok: true, datascript: ds }),
        },
      ],
      isError: false,
    };
  }

  private async handleUpdate(args: any): Promise<ToolResult> {
    if (!args.id) return createErrorResponse('Field "id" is required');
    const { id, ...updates } = args;
    const ds = await updateDataScript(id, updates);
    notifyDataScriptsChanged();

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            ok: true,
            message: `DataScript "${ds.name}" updated. Clients may need to refresh tool list.`,
            datascript: { id: ds.id, name: ds.name, enabled: ds.enabled },
          }),
        },
      ],
      isError: false,
    };
  }

  private async handleDelete(args: any): Promise<ToolResult> {
    if (!args.id) return createErrorResponse('Field "id" is required');
    const ds = await getDataScript(args.id);
    const name = ds?.name || args.id;
    await deleteDataScript(args.id);
    notifyDataScriptsChanged();

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            ok: true,
            message: `DataScript "${name}" deleted. Clients may need to refresh tool list.`,
          }),
        },
      ],
      isError: false,
    };
  }

  private async handleTest(args: any): Promise<ToolResult> {
    if (!args.id) return createErrorResponse('Field "id" is required');
    const ds = await getDataScript(args.id);
    if (!ds) return createErrorResponse(`DataScript not found: ${args.id}`);

    const result = await executeDataScriptById(args.id, args.testArgs || {});

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            ok: result.success,
            scriptName: ds.name,
            result: result.success ? result.data : undefined,
            error: result.error || undefined,
            metrics: result.metrics,
          }),
        },
      ],
      isError: !result.success,
    };
  }
}

export const datascriptManageTool = new DataScriptManageTool();
