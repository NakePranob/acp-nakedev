import * as vscode from 'vscode';
import { EXTENSION_DISPLAY_NAME } from '../constants';

let channel: vscode.OutputChannel | undefined;

export function getLogChannel(): vscode.OutputChannel {
  if (!channel) {
    channel = vscode.window.createOutputChannel(EXTENSION_DISPLAY_NAME);
  }
  return channel;
}

export function log(message: string): void {
  const line = `[${new Date().toISOString()}] ${message}`;
  getLogChannel().appendLine(line);
}

export function logError(message: string, error?: unknown): void {
  const detail = error instanceof Error ? error.stack ?? error.message : String(error ?? '');
  log(`${message}${detail ? `: ${detail}` : ''}`);
}

export function logTraffic(direction: 'send' | 'recv', payload: unknown): void {
  const config = vscode.workspace.getConfiguration('hermes');
  if (!config.get<boolean>('logTraffic', false)) {
    return;
  }
  getLogChannel().appendLine(`[traffic:${direction}] ${JSON.stringify(payload)}`);
}
