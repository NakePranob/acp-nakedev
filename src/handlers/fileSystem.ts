import * as vscode from 'vscode';
import type {
  ReadTextFileRequest,
  ReadTextFileResponse,
  WriteTextFileRequest,
  WriteTextFileResponse,
} from '@agentclientprotocol/sdk';
import {
  getOpenWrittenFiles,
  getRestrictFileAccessToWorkspace,
} from '../core/extensionConfig';
import { additionalWorkspaceDirectories } from '../core/workspaceRoots';
import { assertWorkspaceFileAccess } from '../core/workspacePath';
import { log, logError } from '../utils/logger';

export class FileSystemHandler {
  private guardPath(filePath: string, sessionCwd?: string): void {
    if (!getRestrictFileAccessToWorkspace()) {
      return;
    }
    const extraRoots = sessionCwd ? [sessionCwd, ...additionalWorkspaceDirectories(sessionCwd)] : [];
    assertWorkspaceFileAccess(filePath, extraRoots);
  }

  async readTextFile(params: ReadTextFileRequest): Promise<ReadTextFileResponse> {
    log(`readTextFile: ${params.path}`);
    try {
      this.guardPath(params.path);
      const uri = vscode.Uri.file(params.path);
      const openDoc = vscode.workspace.textDocuments.find(
        (doc) => doc.uri.fsPath === uri.fsPath,
      );

      let content: string;
      if (openDoc) {
        content = openDoc.getText();
      } else {
        const raw = await vscode.workspace.fs.readFile(uri);
        content = Buffer.from(raw).toString('utf-8');
      }

      if (params.line != null || params.limit != null) {
        const lines = content.split('\n');
        const startLine = (params.line ?? 1) - 1;
        const endLine = params.limit ? startLine + params.limit : lines.length;
        content = lines.slice(startLine, endLine).join('\n');
      }

      return { content };
    } catch (error) {
      logError(`readTextFile failed: ${params.path}`, error);
      throw error;
    }
  }

  async writeTextFile(params: WriteTextFileRequest): Promise<WriteTextFileResponse> {
    log(`writeTextFile: ${params.path}`);
    try {
      this.guardPath(params.path);
      const uri = vscode.Uri.file(params.path);
      await vscode.workspace.fs.writeFile(uri, Buffer.from(params.content, 'utf-8'));
      if (getOpenWrittenFiles()) {
        const doc = await vscode.workspace.openTextDocument(uri);
        await vscode.window.showTextDocument(doc, { preview: true, preserveFocus: true });
      }
      return {};
    } catch (error) {
      logError(`writeTextFile failed: ${params.path}`, error);
      throw error;
    }
  }
}
