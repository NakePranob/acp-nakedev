import type { ClientSideConnection } from '@agentclientprotocol/sdk';
import * as vscode from 'vscode';
import { log } from '../utils/logger';

function docUri(doc: vscode.TextDocument): string {
  return doc.uri.toString();
}

function toPosition(pos: vscode.Position): { line: number; character: number } {
  return { line: pos.line, character: pos.character };
}

function toRange(range: vscode.Range): {
  start: { line: number; character: number };
  end: { line: number; character: number };
} {
  return { start: toPosition(range.start), end: toPosition(range.end) };
}

/** Forwards editor lifecycle events to agents that support NES (unstable). */
export class DocumentSyncBridge {
  constructor(
    private readonly getConnection: () => ClientSideConnection | null,
    private readonly getSessionId: () => string | null,
  ) {}

  install(context: vscode.ExtensionContext): void {
    context.subscriptions.push(
      vscode.workspace.onDidOpenTextDocument((doc) => void this.onOpen(doc)),
      vscode.workspace.onDidChangeTextDocument((event) => void this.onChange(event)),
      vscode.workspace.onDidCloseTextDocument((doc) => void this.onClose(doc)),
      vscode.workspace.onDidSaveTextDocument((doc) => void this.onSave(doc)),
      vscode.window.onDidChangeActiveTextEditor((editor) => {
        if (editor) {
          void this.onFocus(editor);
        }
      }),
    );
  }

  private async onOpen(doc: vscode.TextDocument): Promise<void> {
    const conn = this.getConnection();
    const sessionId = this.getSessionId();
    if (!conn?.unstable_didOpenDocument || !sessionId) {
      return;
    }
    try {
      await conn.unstable_didOpenDocument({
        sessionId,
        uri: docUri(doc),
        languageId: doc.languageId,
        version: doc.version,
        text: doc.getText(),
      });
    } catch {
      log('document sync open not supported by agent');
    }
  }

  private async onChange(event: vscode.TextDocumentChangeEvent): Promise<void> {
    const conn = this.getConnection();
    const sessionId = this.getSessionId();
    if (!conn?.unstable_didChangeDocument || !sessionId) {
      return;
    }
    const doc = event.document;
    try {
      await conn.unstable_didChangeDocument({
        sessionId,
        uri: docUri(doc),
        version: doc.version,
        contentChanges: event.contentChanges.map((change) => ({
          range: change.range ? toRange(change.range) : null,
          text: change.text,
        })),
      });
    } catch {
      log('document sync change not supported by agent');
    }
  }

  private async onClose(doc: vscode.TextDocument): Promise<void> {
    const conn = this.getConnection();
    const sessionId = this.getSessionId();
    if (!conn?.unstable_didCloseDocument || !sessionId) {
      return;
    }
    try {
      await conn.unstable_didCloseDocument({ sessionId, uri: docUri(doc) });
    } catch {
      log('document sync close not supported by agent');
    }
  }

  private async onSave(doc: vscode.TextDocument): Promise<void> {
    const conn = this.getConnection();
    const sessionId = this.getSessionId();
    if (!conn?.unstable_didSaveDocument || !sessionId) {
      return;
    }
    try {
      await conn.unstable_didSaveDocument({ sessionId, uri: docUri(doc) });
    } catch {
      log('document sync save not supported by agent');
    }
  }

  private async onFocus(editor: vscode.TextEditor): Promise<void> {
    const conn = this.getConnection();
    const sessionId = this.getSessionId();
    if (!conn?.unstable_didFocusDocument || !sessionId) {
      return;
    }
    const doc = editor.document;
    const visible = editor.visibleRanges[0] ?? editor.selection;
    try {
      await conn.unstable_didFocusDocument({
        sessionId,
        uri: docUri(doc),
        version: doc.version,
        position: toPosition(editor.selection.active),
        visibleRange: toRange(visible),
      });
    } catch {
      log('document sync focus not supported by agent');
    }
  }
}
