import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { HttpHeader, McpServer } from '@agentclientprotocol/sdk';
import * as vscode from 'vscode';
import type { AgentSpawnConfig } from './agent/types';
import { log, logError } from '../utils/logger';

interface CursorMcpEntry {
  command?: string;
  args?: string[];
  url?: string;
  headers?: Record<string, string>;
}

type CursorMcpFile = Record<string, CursorMcpEntry>;

function cursorMcpPath(): string {
  const folders = vscode.workspace.workspaceFolders;
  if (folders?.length) {
    return join(folders[0].uri.fsPath, '.cursor', 'mcp.json');
  }
  return join(homedir(), '.cursor', 'mcp.json');
}

function toHeaders(headers?: Record<string, string>): HttpHeader[] {
  if (!headers) {
    return [];
  }
  return Object.entries(headers).map(([name, value]) => ({ name, value }));
}

function toMcpServer(name: string, entry: CursorMcpEntry): McpServer | null {
  if (entry.url) {
    return {
      type: 'http',
      name,
      url: entry.url,
      headers: toHeaders(entry.headers),
    };
  }
  if (entry.command) {
    return {
      name,
      command: entry.command,
      args: entry.args ?? [],
      env: [],
    };
  }
  return null;
}

/** MCP servers forwarded to the agent when `forwardMcp` is enabled on the agent config. */
export async function loadForwardedMcpServers(agent: AgentSpawnConfig): Promise<McpServer[]> {
  if (agent.hermesCompat && !agent.forwardMcp) {
    return [];
  }
  if (!agent.forwardMcp) {
    return [];
  }

  try {
    const raw = await readFile(cursorMcpPath(), 'utf-8');
    const parsed = JSON.parse(raw) as { mcpServers?: CursorMcpFile };
    const entries = parsed.mcpServers ?? {};
    const servers: McpServer[] = [];
    for (const [name, entry] of Object.entries(entries)) {
      const server = toMcpServer(name, entry);
      if (server) {
        servers.push(server);
      }
    }
    log(`Forwarding ${servers.length} MCP server(s) to agent ${agent.id}`);
    return servers;
  } catch (error) {
    logError('Failed to load MCP config for forwarding', error);
    return [];
  }
}
