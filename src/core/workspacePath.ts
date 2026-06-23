import * as vscode from 'vscode';
import { isPathUnderRoots } from './pathRoots';

export function listWorkspaceRoots(): string[] {
  return (vscode.workspace.workspaceFolders ?? []).map((folder) => folder.uri.fsPath);
}

export function isPathWithinWorkspaceRoots(filePath: string, extraRoots: string[] = []): boolean {
  return isPathUnderRoots(filePath, [...listWorkspaceRoots(), ...extraRoots]);
}

export function assertWorkspaceFileAccess(filePath: string, extraRoots: string[] = []): void {
  if (!isPathWithinWorkspaceRoots(filePath, extraRoots)) {
    throw new Error(`Path is outside workspace roots: ${filePath}`);
  }
}
