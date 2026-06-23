import { readFile } from 'node:fs/promises';
import type { HttpHeader, McpServer } from '@agentclientprotocol/sdk';
import type { AgentSpawnConfig } from './agent/types';
import { resolveIdeMcpConfigPath } from './ideMcpConfig';
import { log, logError } from '../utils/logger';

interface IdeMcpEntry {
  command?: string;
  args?: string[];
  url?: string;
  headers?: Record<string, string>;
}

type IdeMcpFile = Record<string, IdeMcpEntry>;

function toHeaders(headers?: Record<string, string>): HttpHeader[] {
  if (!headers) {
    return [];
  }
  return Object.entries(headers).map(([name, value]) => ({ name, value }));
}

function toMcpServer(name: string, entry: IdeMcpEntry): McpServer | null {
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
  if (!agent.forwardMcp) {
    return [];
  }

  try {
    const configPath = resolveIdeMcpConfigPath();
    const raw = await readFile(configPath, 'utf-8');
    const parsed = JSON.parse(raw) as { mcpServers?: IdeMcpFile };
    const entries = parsed.mcpServers ?? {};
    const servers: McpServer[] = [];
    for (const [name, entry] of Object.entries(entries)) {
      const server = toMcpServer(name, entry);
      if (server) {
        servers.push(server);
      }
    }
    log(`Forwarding ${servers.length} MCP server(s) from ${configPath} to agent ${agent.id}`);
    return servers;
  } catch (error) {
    logError('Failed to load IDE MCP config for forwarding', error);
    return [];
  }
}
