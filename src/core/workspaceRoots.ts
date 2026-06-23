import * as vscode from 'vscode';
import type { AgentSpawnConfig } from './agent/types';
import { getDefaultWorkingDirectory } from './extensionConfig';
import {
  additionalRootsBesides,
  sessionDirectoryParamsFromRoots,
} from './sessionDirectories';

export {
  additionalRootsBesides,
  sessionDirectoryParamsFromRoots,
} from './sessionDirectories';

/** Primary cwd plus any other workspace folder roots (ACP additionalDirectories). */
export function resolveSessionCwd(agent?: Pick<AgentSpawnConfig, 'cwd'> | null): string {
  const perAgent = agent?.cwd?.trim();
  if (perAgent) {
    return perAgent;
  }

  const configured = getDefaultWorkingDirectory().trim();
  if (configured) {
    return configured;
  }
  const folder = vscode.workspace.workspaceFolders?.[0];
  if (!folder) {
    throw new Error('Open a workspace folder or set acpNakedev.defaultWorkingDirectory');
  }
  return folder.uri.fsPath;
}

export function additionalWorkspaceDirectories(cwd: string): string[] {
  const folders = vscode.workspace.workspaceFolders ?? [];
  return additionalRootsBesides(
    cwd,
    folders.map((f) => f.uri.fsPath),
  );
}

export function sessionDirectoryParams(cwd: string): {
  cwd: string;
  additionalDirectories: string[];
} {
  const folders = vscode.workspace.workspaceFolders ?? [];
  return sessionDirectoryParamsFromRoots(
    cwd,
    folders.map((f) => f.uri.fsPath),
  );
}
