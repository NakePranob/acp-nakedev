import * as vscode from 'vscode';
import { Commands } from '../constants';
import { getAgentRegistry, setActiveAgentId } from '../core/agent/registry';
import type { AgentSpawnConfig } from '../core/agent/types';
import {
  getActiveAgentId,
  getConfiguredAgentsRaw,
  updateExtensionSetting,
} from '../core/extensionConfig';

type AgentsConfigEntry = {
  id: string;
  displayName?: string;
  command: string;
  args?: string[];
  cwd?: string;
  hermesCompat?: boolean;
  forwardMcp?: boolean;
  env?: Record<string, string>;
};

function normalizeConfiguredAgents(raw: unknown): AgentsConfigEntry[] {
  if (Array.isArray(raw)) {
    return raw as AgentsConfigEntry[];
  }
  if (raw && typeof raw === 'object') {
    return Object.entries(raw as Record<string, AgentsConfigEntry>).map(([id, entry]) => ({
      ...entry,
      id: entry.id ?? id,
    }));
  }
  return [];
}

async function readConfiguredAgents(): Promise<AgentsConfigEntry[]> {
  return normalizeConfiguredAgents(getConfiguredAgentsRaw()).filter((entry) => entry.id !== 'hermes');
}

async function writeConfiguredAgents(agents: AgentsConfigEntry[]): Promise<void> {
  await updateExtensionSetting('agents', agents);
}

function formatAgentSummary(agent: AgentSpawnConfig): string {
  const parts = [agent.command, ...(agent.args ?? [])].join(' ');
  return parts.length > 60 ? `${parts.slice(0, 57)}…` : parts;
}

export async function showAgentsMenu(): Promise<void> {
  const registry = getAgentRegistry();

  type Item = vscode.QuickPickItem & { action: string; agentId?: string };

  const items: Item[] = [
    {
      label: '$(add) Add agent',
      description: 'Register a new ACP agent in acpNakedev.agents',
      action: 'add',
    },
    { kind: vscode.QuickPickItemKind.Separator, label: 'Configured agents', action: 'sep' },
    ...registry.agents.map((agent) => ({
      label: `${agent.id === registry.activeAgentId ? '$(check) ' : ''}${agent.displayName}`,
      description: `${agent.id} · ${formatAgentSummary(agent)}`,
      detail: agent.hermesCompat ? 'Hermes-compatible' : 'Generic ACP',
      action: 'select' as const,
      agentId: agent.id,
    })),
  ];

  const picked = await vscode.window.showQuickPick(items, {
    title: 'Manage ACP Agents',
    placeHolder: 'Add, edit, or switch agents',
  });

  if (!picked) {
    return;
  }

  switch (picked.action) {
    case 'add':
      await addAgent();
      await showAgentsMenu();
      break;
    case 'select':
      if (!picked.agentId) {
        return;
      }
      await showAgentActions(picked.agentId);
      break;
  }
}

async function showAgentActions(agentId: string): Promise<void> {
  const registry = getAgentRegistry();
  const agent = registry.agents.find((a) => a.id === agentId);
  if (!agent) {
    return;
  }

  const isBuiltinHermes = agentId === 'hermes';
  const items: Array<vscode.QuickPickItem & { action: string }> = [
    {
      label: '$(arrow-swap) Set as active',
      description: registry.activeAgentId === agentId ? 'Currently active' : 'Switch to this agent',
      action: 'activate',
    },
  ];

  if (!isBuiltinHermes) {
    items.push(
      { label: '$(edit) Edit agent', description: 'Change command, args, and flags', action: 'edit' },
      { label: '$(trash) Remove agent', description: 'Delete from acpNakedev.agents', action: 'remove' },
    );
  } else {
    items.push({
      label: '$(settings-gear) Hermes settings',
      description: 'Path and args via hermes.path / hermes.args',
      action: 'hermes-settings',
    });
  }

  const picked = await vscode.window.showQuickPick(items, {
    title: agent.displayName,
    placeHolder: 'Agent actions',
  });

  if (!picked) {
    return;
  }

  switch (picked.action) {
    case 'activate':
      await vscode.commands.executeCommand(Commands.switchAgentById, agentId);
      break;
    case 'edit':
      await editAgent(agentId);
      await showAgentsMenu();
      break;
    case 'remove':
      await removeAgent(agentId);
      await showAgentsMenu();
      break;
    case 'hermes-settings':
      await vscode.commands.executeCommand('workbench.action.openSettings', 'hermes');
      break;
  }
}

async function addAgent(): Promise<void> {
  const id = await vscode.window.showInputBox({
    title: 'Agent ID',
    placeHolder: 'opencode',
    prompt: 'Unique identifier (used in acpNakedev.activeAgent)',
    validateInput: (value) => {
      const trimmed = value.trim();
      if (!trimmed) {
        return 'ID is required';
      }
      if (trimmed === 'hermes') {
        return 'Use built-in Hermes — edit hermes.path / hermes.args instead';
      }
      if (!/^[a-z0-9_-]+$/i.test(trimmed)) {
        return 'Use letters, numbers, hyphens, underscores';
      }
      return undefined;
    },
  });
  if (!id?.trim()) {
    return;
  }

  const displayName = await vscode.window.showInputBox({
    title: 'Display name',
    value: id.trim(),
    placeHolder: 'OpenCode',
  });
  if (displayName === undefined) {
    return;
  }

  const command = await vscode.window.showInputBox({
    title: 'Command',
    placeHolder: 'npx',
    prompt: 'Executable or path to spawn',
  });
  if (!command?.trim()) {
    return;
  }

  const argsRaw = await vscode.window.showInputBox({
    title: 'Arguments',
    placeHolder: 'opencode-ai@latest acp',
    prompt: 'Space-separated args',
  });
  if (argsRaw === undefined) {
    return;
  }

  const hermesCompat = await vscode.window.showQuickPick<
    vscode.QuickPickItem & { value: boolean }
  >(
    [
      { label: 'Generic ACP agent', value: false },
      { label: 'Hermes-compatible (/model, skills CLI)', value: true },
    ],
    { title: 'Agent type', placeHolder: 'Compatibility mode' },
  );
  if (!hermesCompat) {
    return;
  }

  const forwardMcp = await vscode.window.showQuickPick<
    vscode.QuickPickItem & { value: boolean }
  >(
    [
      { label: 'Do not forward IDE MCP', value: false },
      { label: 'Forward IDE MCP config', value: true },
    ],
    { title: 'MCP forwarding', placeHolder: 'Forward IDE MCP servers?' },
  );
  if (!forwardMcp) {
    return;
  }

  const cwd = await vscode.window.showInputBox({
    title: 'Session cwd (optional)',
    placeHolder: 'Leave empty for workspace / acpNakedev.defaultWorkingDirectory',
  });
  if (cwd === undefined) {
    return;
  }

  const agents = await readConfiguredAgents();
  agents.push({
    id: id.trim(),
    displayName: displayName.trim() || id.trim(),
    command: command.trim(),
    args: argsRaw.trim() ? argsRaw.trim().split(/\s+/) : ['acp'],
    cwd: cwd.trim() || undefined,
    hermesCompat: hermesCompat.value,
    forwardMcp: forwardMcp.value,
  });
  await writeConfiguredAgents(agents);
  vscode.window.showInformationMessage(`Added agent "${id.trim()}"`);
}

async function editAgent(agentId: string): Promise<void> {
  const agents = await readConfiguredAgents();
  const index = agents.findIndex((a) => a.id === agentId);
  if (index < 0) {
    return;
  }
  const current = agents[index];

  const displayName = await vscode.window.showInputBox({
    title: 'Display name',
    value: current.displayName ?? agentId,
  });
  if (displayName === undefined) {
    return;
  }

  const command = await vscode.window.showInputBox({
    title: 'Command',
    value: current.command,
  });
  if (!command?.trim()) {
    return;
  }

  const argsRaw = await vscode.window.showInputBox({
    title: 'Arguments',
    value: (current.args ?? ['acp']).join(' '),
  });
  if (argsRaw === undefined) {
    return;
  }

  const hermesCompat = await vscode.window.showQuickPick<
    vscode.QuickPickItem & { value: boolean }
  >(
    [
      { label: 'Generic ACP agent', value: false },
      { label: 'Hermes-compatible', value: true },
    ],
    { title: 'Agent type' },
  );
  if (!hermesCompat) {
    return;
  }

  const forwardMcp = await vscode.window.showQuickPick<
    vscode.QuickPickItem & { value: boolean }
  >(
    [
      { label: 'Do not forward IDE MCP', value: false },
      { label: 'Forward IDE MCP config', value: true },
    ],
    { title: 'MCP forwarding' },
  );
  if (!forwardMcp) {
    return;
  }

  const cwd = await vscode.window.showInputBox({
    title: 'Session cwd (optional)',
    value: current.cwd ?? '',
  });
  if (cwd === undefined) {
    return;
  }

  agents[index] = {
    ...current,
    displayName: displayName.trim() || agentId,
    command: command.trim(),
    args: argsRaw.trim() ? argsRaw.trim().split(/\s+/) : ['acp'],
    cwd: cwd.trim() || undefined,
    hermesCompat: hermesCompat.value,
    forwardMcp: forwardMcp.value,
  };
  await writeConfiguredAgents(agents);
  vscode.window.showInformationMessage(`Updated agent "${agentId}"`);
}

async function removeAgent(agentId: string): Promise<void> {
  const confirm = await vscode.window.showWarningMessage(
    `Remove agent "${agentId}" from acpNakedev.agents?`,
    { modal: true },
    'Remove',
  );
  if (confirm !== 'Remove') {
    return;
  }

  const agents = (await readConfiguredAgents()).filter((a) => a.id !== agentId);
  await writeConfiguredAgents(agents);

  const active = getActiveAgentId();
  if (active === agentId) {
    await setActiveAgentId('hermes');
    await vscode.commands.executeCommand(Commands.switchAgentById, 'hermes');
  }

  vscode.window.showInformationMessage(`Removed agent "${agentId}"`);
}
