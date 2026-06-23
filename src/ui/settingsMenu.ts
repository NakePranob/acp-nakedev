import * as vscode from 'vscode';
import {
  CONFIG_SECTION,
  getDefaultWorkingDirectory,
  getExtensionConfiguration,
  updateExtensionSetting,
} from '../core/extensionConfig';
import { getActiveAgent, getActiveAgentDisplayName } from '../core/agent/registry';
import { Commands, EXTENSION_DISPLAY_NAME } from '../constants';

export interface SettingsToggle {
  key: string;
  label: string;
  description: string;
}

const TOGGLES: SettingsToggle[] = [
  {
    key: 'showThoughts',
    label: 'Show thinking stream',
    description: 'Display agent thought chunks in the chat panel',
  },
  {
    key: 'autoApprovePermissions',
    label: 'Auto-approve permissions',
    description: 'Skip permission prompts for tool calls',
  },
  {
    key: 'logTraffic',
    label: 'Log ACP traffic',
    description: 'Write protocol messages to the ACP output channel',
  },
  {
    key: 'openWrittenFiles',
    label: 'Open written files',
    description: 'Open files in the editor when the agent writes them via ACP',
  },
];

type SettingsAction =
  | { kind: 'open-settings' }
  | { kind: 'toggle'; toggle: SettingsToggle }
  | { kind: 'edit-path' }
  | { kind: 'edit-cwd' }
  | { kind: 'show-log' }
  | { kind: 'doctor' }
  | { kind: 'switch-agent' }
  | { kind: 'manage-agents' };


export async function showSettingsMenu(): Promise<void> {
  const config = getExtensionConfiguration();
  const hermesConfig = vscode.workspace.getConfiguration('hermes');
  const agent = getActiveAgent();
  const agentName = getActiveAgentDisplayName();
  const hermesCompat = Boolean(agent.hermesCompat);

  const items: Array<vscode.QuickPickItem & { action: SettingsAction }> = [
    {
      label: '$(settings-gear) Open Settings',
      description: 'ACP Nakedev extension settings',
      action: { kind: 'open-settings' },
    },
    {
      label: '$(folder) Session working directory',
      description: getDefaultWorkingDirectory() || '(workspace folder)',
      action: { kind: 'edit-cwd' },
    },
  ];

  if (hermesCompat) {
    items.splice(1, 0, {
      label: '$(symbol-file) Hermes executable',
      description: hermesConfig.get<string>('path', 'hermes'),
      action: { kind: 'edit-path' },
    });
  }

  items.push(
    { kind: vscode.QuickPickItemKind.Separator, label: 'Options', action: { kind: 'open-settings' } },
    ...TOGGLES.map((toggle) => ({
      label: `${config.get<boolean>(toggle.key, false) ? '$(check)' : '$(circle-outline)'} ${toggle.label}`,
      description: toggle.description,
      action: { kind: 'toggle' as const, toggle },
    })),
    { kind: vscode.QuickPickItemKind.Separator, label: 'Diagnostics', action: { kind: 'open-settings' } },
    {
      label: '$(output) Show log',
      description: 'ACP output channel',
      action: { kind: 'show-log' },
    },
  );

  if (hermesCompat) {
    items.push({
      label: '$(terminal) Run hermes doctor',
      description: 'Check Hermes installation in terminal',
      action: { kind: 'doctor' },
    });
  }

  items.push({
    label: '$(arrow-swap) Switch ACP agent',
    description: `Active: ${agentName}`,
    action: { kind: 'switch-agent' },
  });

  items.push({
    label: '$(server) Manage agents',
    description: 'Add, edit, or remove acpNakedev.agents',
    action: { kind: 'manage-agents' },
  });

  const picked = await vscode.window.showQuickPick(items, {
    title: `${EXTENSION_DISPLAY_NAME} — ${agentName}`,
    placeHolder: 'Configure extension',
  });

  if (!picked) {
    return;
  }

  switch (picked.action.kind) {
    case 'open-settings':
      await vscode.commands.executeCommand('workbench.action.openSettings', CONFIG_SECTION);
      break;
    case 'toggle':
      await updateExtensionSetting(
        picked.action.toggle.key,
        !config.get<boolean>(picked.action.toggle.key, false),
      );
      await showSettingsMenu();
      break;
    case 'edit-path': {
      const value = await vscode.window.showInputBox({
        title: 'Hermes executable path',
        value: hermesConfig.get<string>('path', 'hermes'),
        placeHolder: 'hermes',
      });
      if (value !== undefined) {
        await hermesConfig.update('path', value.trim() || 'hermes', vscode.ConfigurationTarget.Global);
      }
      break;
    }
    case 'edit-cwd': {
      const value = await vscode.window.showInputBox({
        title: 'Session working directory',
        value: getDefaultWorkingDirectory(),
        placeHolder: 'Leave empty to use workspace folder',
      });
      if (value !== undefined) {
        await updateExtensionSetting('defaultWorkingDirectory', value.trim());
      }
      break;
    }
    case 'show-log':
      await vscode.commands.executeCommand(Commands.showLog);
      break;
    case 'doctor': {
      const hermesPath = hermesConfig.get<string>('path', 'hermes');
      const terminal = vscode.window.createTerminal({ name: 'ACP Doctor' });
      terminal.show();
      terminal.sendText(`${hermesPath} doctor`, true);
      break;
    }
    case 'switch-agent':
      await vscode.commands.executeCommand(Commands.switchAgent);
      break;
    case 'manage-agents':
      await vscode.commands.executeCommand(Commands.manageAgents);
      break;
  }
}

/** @deprecated Use showSettingsMenu */
export const showHermesSettingsMenu = showSettingsMenu;
