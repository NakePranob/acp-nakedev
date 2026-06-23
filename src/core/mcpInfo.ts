import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import * as vscode from 'vscode';
import type { AgentSpawnConfig } from './agent/types';
import { logError } from '../utils/logger';

export interface McpDisplayEntry {
  name: string;
  source: 'hermes' | 'forwarded';
  transport: string;
  status: 'configured';
  configPath: string;
  configLabel: string;
}

export function hermesMcpConfigPath(): string {
  return join(process.env.HERMES_HOME?.trim() || join(homedir(), '.hermes'), 'config.yaml');
}

export function cursorMcpConfigPath(): string {
  const folders = vscode.workspace.workspaceFolders;
  if (folders?.length) {
    return join(folders[0].uri.fsPath, '.cursor', 'mcp.json');
  }
  return join(homedir(), '.cursor', 'mcp.json');
}

/** Parse server names from Hermes config.yaml mcp_servers block. */
function parseHermesMcpNames(content: string, configPath: string): McpDisplayEntry[] {
  const entries: McpDisplayEntry[] = [];
  const lines = content.split('\n');
  let inMcp = false;
  let mcpIndent = 0;

  for (const line of lines) {
    if (/^\s*mcp_servers\s*:/.test(line) || /^\s*mcp\s*:/.test(line)) {
      inMcp = true;
      mcpIndent = line.match(/^(\s*)/)?.[1]?.length ?? 0;
      continue;
    }
    if (!inMcp) {
      continue;
    }
    const indent = line.match(/^(\s*)/)?.[1]?.length ?? 0;
    if (line.trim() && indent <= mcpIndent) {
      inMcp = false;
      continue;
    }
    const serverMatch = line.match(/^\s{2,}([a-zA-Z0-9_-]+)\s*:/);
    if (serverMatch && indent === mcpIndent + 2) {
      const name = serverMatch[1];
      if (name !== 'command' && name !== 'args' && name !== 'url' && name !== 'env') {
        entries.push({
          name,
          source: 'hermes',
          transport: 'stdio/http',
          status: 'configured',
          configPath,
          configLabel: '~/.hermes/config.yaml',
        });
      }
    }
  }
  return entries;
}

async function listHermesMcpServers(): Promise<McpDisplayEntry[]> {
  const configPath = hermesMcpConfigPath();
  try {
    const raw = await readFile(configPath, 'utf-8');
    return parseHermesMcpNames(raw, configPath);
  } catch (error) {
    logError('Failed to read Hermes MCP config', error);
    return [];
  }
}

async function listForwardedMcpNames(): Promise<McpDisplayEntry[]> {
  const configPath = cursorMcpConfigPath();
  try {
    const raw = await readFile(configPath, 'utf-8');
    const parsed = JSON.parse(raw) as {
      mcpServers?: Record<string, { url?: string; command?: string }>;
    };
    return Object.entries(parsed.mcpServers ?? {}).map(([name, entry]) => ({
      name,
      source: 'forwarded' as const,
      transport: entry.url ? 'http' : 'stdio',
      status: 'configured' as const,
      configPath,
      configLabel: '.cursor/mcp.json',
    }));
  } catch {
    return [];
  }
}

/** MCP servers visible for the active agent (read-only display). */
export async function listMcpForDisplay(agent: AgentSpawnConfig): Promise<McpDisplayEntry[]> {
  const entries: McpDisplayEntry[] = [];
  if (agent.hermesCompat) {
    entries.push(...(await listHermesMcpServers()));
  }
  if (agent.forwardMcp) {
    entries.push(...(await listForwardedMcpNames()));
  }
  return entries;
}

export async function openMcpConfig(source: 'hermes' | 'forwarded'): Promise<void> {
  const path = source === 'hermes' ? hermesMcpConfigPath() : cursorMcpConfigPath();
  const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(path));
  await vscode.window.showTextDocument(doc);
}
