import * as vscode from 'vscode';
import { DEFAULT_AGENTS } from './agent/defaultAgents';

/** VS Code settings section for this extension (avoids collision with formulahendry.acp-client). */
export const CONFIG_SECTION = 'acpNakedev';

const LEGACY_ACP_SECTION = 'acp';
const LEGACY_HERMES_SECTION = 'hermes';

type LegacyKey = { section: string; key: string };

function readWithLegacy<T>(key: string, legacy: LegacyKey[], defaultValue: T): T {
  const primary = vscode.workspace.getConfiguration(CONFIG_SECTION).get<T>(key);
  if (primary !== undefined) {
    return primary;
  }
  for (const entry of legacy) {
    const value = vscode.workspace.getConfiguration(entry.section).get<T>(entry.key);
    if (value !== undefined) {
      return value;
    }
  }
  return defaultValue;
}

function hasUserOverride(section: string, key: string): boolean {
  const inspected = vscode.workspace.getConfiguration(section).inspect(key);
  return inspected?.globalValue !== undefined || inspected?.workspaceValue !== undefined;
}

export function getExtensionConfiguration(): vscode.WorkspaceConfiguration {
  return vscode.workspace.getConfiguration(CONFIG_SECTION);
}

export function getDefaultWorkingDirectory(): string {
  return readWithLegacy('defaultWorkingDirectory', [{ section: LEGACY_HERMES_SECTION, key: 'cwd' }], '');
}

export function getAutoApprovePermissions(): boolean {
  return readWithLegacy(
    'autoApprovePermissions',
    [{ section: LEGACY_HERMES_SECTION, key: 'autoApprovePermissions' }],
    false,
  );
}

export function getLogTraffic(): boolean {
  return readWithLegacy('logTraffic', [{ section: LEGACY_HERMES_SECTION, key: 'logTraffic' }], false);
}

export function getShowThoughts(): boolean {
  return readWithLegacy('showThoughts', [{ section: LEGACY_HERMES_SECTION, key: 'showThoughts' }], false);
}

export function getOpenWrittenFiles(): boolean {
  return readWithLegacy(
    'openWrittenFiles',
    [{ section: LEGACY_HERMES_SECTION, key: 'openWrittenFiles' }],
    false,
  );
}

export function getMcpConfigPath(): string {
  return getExtensionConfiguration().get<string>('mcpConfigPath', '');
}

export function getRestrictFileAccessToWorkspace(): boolean {
  return getExtensionConfiguration().get<boolean>('restrictFileAccessToWorkspace', true);
}

export function getActiveAgentId(): string {
  return readWithLegacy(
    'activeAgent',
    [{ section: LEGACY_ACP_SECTION, key: 'activeAgent' }],
    'hermes',
  );
}

export function getConfiguredAgentsRaw(): unknown {
  if (hasUserOverride(CONFIG_SECTION, 'agents')) {
    return getExtensionConfiguration().get('agents');
  }
  if (hasUserOverride(LEGACY_ACP_SECTION, 'agents')) {
    return vscode.workspace.getConfiguration(LEGACY_ACP_SECTION).get('agents');
  }
  return getExtensionConfiguration().get('agents', DEFAULT_AGENTS);
}

export async function updateExtensionSetting<T>(
  key: string,
  value: T,
  target: vscode.ConfigurationTarget = vscode.ConfigurationTarget.Global,
): Promise<void> {
  await getExtensionConfiguration().update(key, value, target);
}
