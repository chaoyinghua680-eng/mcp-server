import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { setupTools } from './register-tools';

/**
 * Pool of all currently active SSE-connected MCP Server instances.
 * Each SSE connection gets its own Server instance (1-client : 1-server).
 * On disconnect, the instance is removed from this set.
 */
export const activeMcpServers = new Set<Server>();

/**
 * Broadcast a tool-list-changed notification to every active SSE client.
 * Best-effort: individual failures are logged and skipped.
 */
export const broadcastToolListChanged = async (): Promise<void> => {
  const promises = Array.from(activeMcpServers).map((server) =>
    server.notification({ method: 'notifications/tools/list_changed' }).catch(() => {
      /* best-effort: client may not support notifications or may have disconnected */
    }),
  );
  await Promise.allSettled(promises);
};

/**
 * Create a brand-new MCP Server instance for a single SSE connection.
 * Never reuse across connections — MCP SDK binds Server 1:1 to Transport.
 */
export const createMcpServer = (): Server => {
  const server = new Server(
    {
      name: 'ChromeMcpServer',
      version: '1.0.0',
    },
    {
      capabilities: {
        tools: {},
      },
    },
  );
  setupTools(server);
  return server;
};

// ---------------------------------------------------------------------------
// Legacy pointer: tracks the most-recently-created SSE Server instance.
// New code should prefer activeMcpServers / broadcastToolListChanged.
// ---------------------------------------------------------------------------
export let mcpServer: Server | null = null;

/** Update the legacy mcpServer pointer (called by the SSE route on connect/disconnect).
 * When clearing (instance === null), callerInstance must match the current pointer
 * to avoid a late-arriving close event from a stale connection wiping out a newer one.
 */
export const setMcpServer = (instance: Server | null, callerInstance?: Server): void => {
  if (instance === null) {
    if (mcpServer === callerInstance) {
      mcpServer = null;
    }
  } else {
    mcpServer = instance;
  }
};
