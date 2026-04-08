/**
 * DataScript Store — CRUD operations for DataScript records.
 * Stores in chrome.storage.local under STORAGE_KEYS.DATASCRIPTS.
 */
import { STORAGE_KEYS } from '@/common/constants';
import type { DataScript } from 'chrome-mcp-shared';

const STORAGE_KEY = STORAGE_KEYS.DATASCRIPTS;

// ============================================================
// Core CRUD
// ============================================================

export async function loadAllDataScripts(): Promise<Record<string, DataScript>> {
  const res = await chrome.storage.local.get([STORAGE_KEY]);
  return (res[STORAGE_KEY] as Record<string, DataScript>) || {};
}

async function saveAllDataScripts(records: Record<string, DataScript>): Promise<void> {
  await chrome.storage.local.set({ [STORAGE_KEY]: records });
}

/**
 * List all DataScripts, optionally filtered by enabled status.
 */
export async function listDataScripts(enabledOnly = false): Promise<DataScript[]> {
  const all = await loadAllDataScripts();
  const items = Object.values(all);
  return enabledOnly ? items.filter((ds) => ds.enabled) : items;
}

/**
 * Get a single DataScript by ID.
 */
export async function getDataScript(id: string): Promise<DataScript | null> {
  const all = await loadAllDataScripts();
  return all[id] || null;
}

/**
 * Find a DataScript by its MCP tool name.
 */
export async function findByName(name: string): Promise<DataScript | null> {
  const all = await loadAllDataScripts();
  return Object.values(all).find((ds) => ds.name === name) || null;
}

/**
 * Generate a deterministic ID from the script name.
 */
function generateId(name: string): string {
  // Simple FNV-1a hash for deterministic IDs
  let h = 0x811c9dc5;
  const str = `datascript:${name}`;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h += (h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24);
  }
  return `ds_${(h >>> 0).toString(16)}`;
}

/**
 * Validate a DataScript name (must be valid as MCP tool name).
 */
function validateName(name: string): string | null {
  if (!name || name.length < 2) return 'Name must be at least 2 characters';
  if (!/^[a-z][a-z0-9_]*$/.test(name)) {
    return 'Name must be lowercase, start with a letter, and contain only letters/numbers/underscores';
  }
  if (name.length > 64) return 'Name must be 64 characters or less';
  return null;
}

export interface CreateDataScriptArgs {
  name: string;
  description: string;
  script: string;
  matches: string[];
  excludes?: string[];
  inputSchema?: {
    properties: Record<string, any>;
    required: string[];
  };
  outputDescription?: string;
  timeout?: number;
  retryCount?: number;
}

/**
 * Create a new DataScript.
 */
export async function createDataScript(args: CreateDataScriptArgs): Promise<DataScript> {
  const nameError = validateName(args.name);
  if (nameError) throw new Error(nameError);
  if (!args.script || args.script.trim().length === 0) throw new Error('Script cannot be empty');
  if (!args.matches || args.matches.length === 0) {
    throw new Error('At least one URL match pattern is required');
  }

  const all = await loadAllDataScripts();

  // Check name uniqueness
  const existing = Object.values(all).find((ds) => ds.name === args.name);
  if (existing)
    throw new Error(`A DataScript with name "${args.name}" already exists (id: ${existing.id})`);

  const id = generateId(args.name);
  const now = Date.now();

  const ds: DataScript = {
    id,
    name: args.name,
    description: args.description,
    script: args.script,
    matches: args.matches,
    excludes: args.excludes || [],
    enabled: true,
    inputSchema: {
      type: 'object',
      properties: args.inputSchema?.properties || {},
      required: args.inputSchema?.required || [],
    },
    outputDescription: args.outputDescription,
    timeout: args.timeout || 30000,
    retryCount: args.retryCount || 0,
    createdAt: now,
    updatedAt: now,
    executeCount: 0,
  };

  all[id] = ds;
  await saveAllDataScripts(all);
  return ds;
}

/**
 * Update an existing DataScript.
 */
export async function updateDataScript(
  id: string,
  updates: Partial<Omit<DataScript, 'id' | 'createdAt'>>,
): Promise<DataScript> {
  const all = await loadAllDataScripts();
  const ds = all[id];
  if (!ds) throw new Error(`DataScript not found: ${id}`);

  // If name is being changed, validate it
  if (updates.name && updates.name !== ds.name) {
    const nameError = validateName(updates.name);
    if (nameError) throw new Error(nameError);
    const conflict = Object.values(all).find((d) => d.name === updates.name && d.id !== id);
    if (conflict) throw new Error(`Name "${updates.name}" is already in use`);
  }

  // Apply updates
  if (updates.name !== undefined) ds.name = updates.name;
  if (updates.description !== undefined) ds.description = updates.description;
  if (updates.script !== undefined) ds.script = updates.script;
  if (updates.matches !== undefined) ds.matches = updates.matches;
  if (updates.excludes !== undefined) ds.excludes = updates.excludes;
  if (updates.enabled !== undefined) ds.enabled = updates.enabled;
  if (updates.inputSchema !== undefined) ds.inputSchema = updates.inputSchema;
  if (updates.outputDescription !== undefined) ds.outputDescription = updates.outputDescription;
  if (updates.timeout !== undefined) ds.timeout = updates.timeout;
  if (updates.retryCount !== undefined) ds.retryCount = updates.retryCount;
  ds.updatedAt = Date.now();

  all[id] = ds;
  await saveAllDataScripts(all);
  return ds;
}

/**
 * Delete a DataScript by ID.
 */
export async function deleteDataScript(id: string): Promise<void> {
  const all = await loadAllDataScripts();
  if (!all[id]) throw new Error(`DataScript not found: ${id}`);
  delete all[id];
  await saveAllDataScripts(all);
}
