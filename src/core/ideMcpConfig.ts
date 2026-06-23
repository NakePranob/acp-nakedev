import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, relative } from 'node:path';
import * as vscode from 'vscode';
import { getMcpConfigPath } from './extensionConfig';

function workspaceMcpCandidates(): string[] {
  const folders = vscode.workspace.workspaceFolders ?? [];
  const paths: string[] = [];
  for (const folder of folders) {
    const root = folder.uri.fsPath;
    paths.push(join(root, '.cursor', 'mcp.json'));
    paths.push(join(root, '.vscode', 'mcp.json'));
  }
  return paths;
}

function userMcpCandidates(): string[] {
  const home = homedir();
  return [join(home, '.cursor', 'mcp.json'), join(home, '.vscode', 'mcp.json')];
}

/** Resolve IDE MCP config file (Cursor / VS Code). */
export function resolveIdeMcpConfigPath(): string {
  const configured = getMcpConfigPath().trim();
  if (configured) {
    return configured;
  }

  for (const path of [...workspaceMcpCandidates(), ...userMcpCandidates()]) {
    if (existsSync(path)) {
      return path;
    }
  }

  const workspaceDefault = workspaceMcpCandidates()[0];
  if (workspaceDefault) {
    return workspaceDefault;
  }
  return join(homedir(), '.cursor', 'mcp.json');
}

export function ideMcpConfigLabel(configPath: string): string {
  const folders = vscode.workspace.workspaceFolders ?? [];
  for (const folder of folders) {
    const rel = relative(folder.uri.fsPath, configPath);
    if (!rel.startsWith('..')) {
      return rel;
    }
  }
  const home = homedir();
  if (configPath.startsWith(home)) {
    return `~${configPath.slice(home.length)}`;
  }
  return configPath;
}
