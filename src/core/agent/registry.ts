import * as vscode from 'vscode';
import { DEFAULT_AGENTS } from './defaultAgents';
import { resolveHermesPath } from '../../utils/hermesPath';
import type { AgentRegistrySnapshot, AgentSpawnConfig } from './types';

const DEFAULT_HERMES_ID = 'hermes';

function defaultHermesAgent(): AgentSpawnConfig {
  const config = vscode.workspace.getConfiguration('hermes');
  const configured = config.get<string>('path', 'hermes');
  return {
    id: DEFAULT_HERMES_ID,
    displayName: 'Hermes',
    command: resolveHermesPath(configured),
    args: config.get<string[]>('args', ['acp']),
    hermesCompat: true,
  };
}

function normalizeAgentEntries(
  raw: unknown,
): Partial<AgentSpawnConfig>[] {
  if (Array.isArray(raw)) {
    return raw;
  }
  if (raw && typeof raw === 'object') {
    return Object.entries(raw as Record<string, Partial<AgentSpawnConfig>>).map(
      ([id, entry]) => ({
        ...entry,
        id: entry.id ?? id,
      }),
    );
  }
  return [];
}

/**
 * Resolves configured ACP agents. Today only Hermes is wired; additional agents
 * can be registered via `acp.agents` without changing session/connection code.
 */
export function getAgentRegistry(): AgentRegistrySnapshot {
  const config = vscode.workspace.getConfiguration('acp');
  const activeAgentId = config.get<string>('activeAgent', DEFAULT_HERMES_ID);
  const configured = normalizeAgentEntries(config.get<unknown>('agents', DEFAULT_AGENTS));

  const extraAgents = configured.map((entry, index) => ({
    id: entry.id?.trim() || `agent-${index + 1}`,
    displayName: entry.displayName?.trim() || entry.id?.trim() || `Agent ${index + 1}`,
    command: entry.command?.trim() || 'hermes',
    args: entry.args?.length ? entry.args : ['acp'],
    cwd: entry.cwd?.trim() || undefined,
    hermesCompat: entry.hermesCompat ?? entry.id === DEFAULT_HERMES_ID,
    forwardMcp: entry.forwardMcp ?? false,
    env: entry.env,
  }));

  const agents: AgentSpawnConfig[] = [defaultHermesAgent()];
  for (const entry of extraAgents) {
    if (!agents.some((agent) => agent.id === entry.id)) {
      agents.push(entry);
    }
  }

  const active =
    agents.find((agent) => agent.id === activeAgentId)?.id ?? agents[0]?.id ?? DEFAULT_HERMES_ID;

  return { activeAgentId: active, agents };
}

export function getActiveAgentDisplayName(): string {
  return getActiveAgent().displayName;
}

export function getActiveAgent(): AgentSpawnConfig {
  const registry = getAgentRegistry();
  return (
    registry.agents.find((agent) => agent.id === registry.activeAgentId) ?? defaultHermesAgent()
  );
}
