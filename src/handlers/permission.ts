import * as vscode from 'vscode';
import type { RequestPermissionRequest, RequestPermissionResponse } from '@agentclientprotocol/sdk';
import { getAutoApprovePermissions } from '../core/extensionConfig';
import { log } from '../utils/logger';

interface PermissionOptionItem extends vscode.QuickPickItem {
  optionId: string;
}

export interface PermissionOptionView {
  optionId: string;
  label: string;
  kind: string;
  description: string;
}

export interface PermissionRequestView {
  id: number;
  sessionId: string;
  title: string;
  detail: string;
  diffPreview?: string;
  changedFiles: string[];
  addedLines: number;
  removedLines: number;
  options: PermissionOptionView[];
}

interface PendingPermission {
  sessionId: string;
  request: PermissionRequestView;
  quickPick?: vscode.QuickPick<PermissionOptionItem>;
  resolve: (response: RequestPermissionResponse) => void;
}

interface PermissionSummary {
  detail: string;
  diffPreview?: string;
  changedFiles: string[];
  addedLines: number;
  removedLines: number;
}

function truncate(value: string, max = 140): string {
  const normalized = value.replace(/\s+/g, ' ').trim();
  if (normalized.length <= max) {
    return normalized;
  }
  return `${normalized.slice(0, max - 1)}…`;
}

function extractDiffPreview(params: RequestPermissionRequest): string | undefined {
  const raw = params.toolCall?.rawInput as Record<string, unknown> | undefined;
  if (typeof raw?.diff === 'string') {
    return raw.diff;
  }
  const content = (
    params.toolCall as {
      content?: Array<{ type?: string; oldText?: string; newText?: string; path?: string }>;
    }
  )?.content;
  if (!content?.length) {
    return undefined;
  }
  const lines: string[] = [];
  for (const block of content) {
    if (block.type === 'diff' && block.path) {
      lines.push(`diff --git a/${block.path} b/${block.path}`);
      lines.push(`--- a/${block.path}`);
      lines.push(`+++ b/${block.path}`);
      if (block.oldText) {
        for (const line of block.oldText.slice(0, 2000).split('\n')) {
          lines.push(`-${line}`);
        }
      }
      if (block.newText) {
        for (const line of block.newText.slice(0, 2000).split('\n')) {
          lines.push(`+${line}`);
        }
      }
      lines.push('');
    }
  }
  return lines.length ? lines.join('\n') : undefined;
}

function buildPermissionSummary(params: RequestPermissionRequest): PermissionSummary {
  const raw = (params.toolCall?.rawInput as Record<string, unknown> | undefined) ?? {};
  const parts: string[] = [];

  if (typeof raw.command === 'string' && raw.command.trim()) {
    parts.push(`Command: ${truncate(raw.command)}`);
  }

  if (typeof raw.path === 'string' && raw.path.trim()) {
    parts.push(`Path: ${raw.path}`);
  }

  const content = (
    params.toolCall as {
      content?: Array<{ type?: string; path?: string }>;
    }
  )?.content;
  const diffPaths = new Set(
    (content ?? [])
      .filter((entry) => entry.type === 'diff' && entry.path)
      .map((entry) => entry.path as string),
  );
  let addedLines = 0;
  let removedLines = 0;

  const diffContent = (
    params.toolCall as {
      content?: Array<{ type?: string; oldText?: string; newText?: string; path?: string }>;
    }
  )?.content;
  for (const entry of diffContent ?? []) {
    if (entry.type !== 'diff') {
      continue;
    }
    addedLines += entry.newText ? entry.newText.split('\n').length : 0;
    removedLines += entry.oldText ? entry.oldText.split('\n').length : 0;
  }

  if (diffPaths.size > 0) {
    const files = Array.from(diffPaths);
    const fileLabel =
      files.length === 1
        ? `File change: ${files[0]}`
        : `File changes: ${files.length} files`;
    parts.push(fileLabel);
  }

  if (addedLines || removedLines) {
    parts.push(`+${addedLines} -${removedLines}`);
  }

  if (parts.length === 0 && params.toolCall?.kind) {
    parts.push(`Action: ${params.toolCall.kind}`);
  }

  return {
    detail: parts.join(' • '),
    diffPreview: extractDiffPreview(params),
    changedFiles: Array.from(diffPaths),
    addedLines,
    removedLines,
  };
}

function describeOptionKind(kind: string): string {
  const normalized = kind.toLowerCase().replaceAll('_', '-');
  if (normalized === 'allow-once') {
    return 'Allow this request once';
  }
  if (normalized === 'allow-for-session' || normalized === 'allow-session') {
    return 'Allow similar requests for this session';
  }
  if (normalized === 'deny-once') {
    return 'Deny this request once';
  }
  if (normalized === 'deny-for-session' || normalized === 'deny-session') {
    return 'Deny similar requests for this session';
  }
  return kind.replace(/[-_]/g, ' ');
}

export class PermissionHandler {
  private pending = new Map<number, PendingPermission>();
  private nextId = 1;
  private listeners = new Set<(request: PermissionRequestView | null) => void>();

  addListener(listener: (request: PermissionRequestView | null) => void): void {
    this.listeners.add(listener);
  }

  removeListener(listener: (request: PermissionRequestView | null) => void): void {
    this.listeners.delete(listener);
  }

  resolveRequest(requestId: number, optionId?: string): boolean {
    const pending = this.pending.get(requestId);
    if (!pending) {
      return false;
    }
    if (!optionId) {
      pending.resolve({ outcome: { outcome: 'cancelled' } });
      return true;
    }
    pending.resolve({
      outcome: { outcome: 'selected', optionId },
    });
    return true;
  }

  async openDiffPreview(requestId: number): Promise<boolean> {
    const pending = this.pending.get(requestId);
    const request = pending?.request;
    if (!request?.diffPreview) {
      return false;
    }

    const doc = await vscode.workspace.openTextDocument({
      content: request.diffPreview,
      language: 'diff',
    });
    await vscode.window.showTextDocument(doc, { preview: true, preserveFocus: true });
    return true;
  }

  getPendingRequestsForSession(sessionId: string): PermissionRequestView[] {
    return Array.from(this.pending.values())
      .filter((entry) => entry.sessionId === sessionId)
      .map((entry) => entry.request);
  }

  cancelPendingForSession(sessionId: string): number {
    let cancelled = 0;
    for (const [id, pending] of this.pending) {
      if (pending.sessionId !== sessionId) {
        continue;
      }
      pending.quickPick?.hide();
      pending.resolve({ outcome: { outcome: 'cancelled' } });
      this.pending.delete(id);
      this.emit(null);
      cancelled++;
    }
    if (cancelled) {
      log(`Cancelled ${cancelled} pending permission(s) for session ${sessionId.slice(0, 8)}`);
    }
    return cancelled;
  }

  async requestPermission(params: RequestPermissionRequest): Promise<RequestPermissionResponse> {
    const autoApprove = getAutoApprovePermissions();
    const title = params.toolCall?.title ?? 'Permission Request';
    const sessionId = params.sessionId;

    log(`requestPermission: ${title}`);

    if (autoApprove) {
      const allowOption = params.options.find((o) => o.kind.startsWith('allow'));
      if (allowOption) {
        return {
          outcome: { outcome: 'selected', optionId: allowOption.optionId },
        };
      }
    }

    const items = params.options.map((option) => {
      const icon = option.kind.startsWith('allow') ? '$(check)' : '$(x)';
      return {
        label: `${icon} ${option.name}`,
        description: describeOptionKind(option.kind),
        detail: '',
        optionId: option.optionId,
      };
    });

    const summary = buildPermissionSummary(params);
    const requestId = this.nextId++;
    const request: PermissionRequestView = {
      id: requestId,
      sessionId,
      title,
      detail: summary.detail,
      diffPreview: summary.diffPreview,
      changedFiles: summary.changedFiles,
      addedLines: summary.addedLines,
      removedLines: summary.removedLines,
      options: params.options.map((option) => ({
        optionId: option.optionId,
        label: option.name,
        kind: option.kind,
        description: describeOptionKind(option.kind),
      })),
    };

    for (const item of items) {
      item.detail = summary.detail;
    }

    if (this.listeners.size > 0) {
      return new Promise<RequestPermissionResponse>((resolve) => {
        const finish = (response: RequestPermissionResponse) => {
          this.pending.delete(requestId);
          this.emit(null);
          resolve(response);
        };
        this.pending.set(requestId, { sessionId, request, resolve: finish });
        this.emit(request);
      });
    }

    return new Promise<RequestPermissionResponse>((resolve) => {
      const quickPick = vscode.window.createQuickPick<PermissionOptionItem>();
      const diffButton: vscode.QuickInputButton = {
        iconPath: new vscode.ThemeIcon('diff'),
        tooltip: 'Open diff preview',
      };
      const settingsButton: vscode.QuickInputButton = {
        iconPath: new vscode.ThemeIcon('settings-gear'),
        tooltip: 'Permission settings',
      };

      quickPick.title = 'Agent Permission Request';
      quickPick.placeholder = summary.detail ? `${title} — ${summary.detail}` : title;
      quickPick.items = items;
      quickPick.matchOnDescription = true;
      quickPick.matchOnDetail = true;
      quickPick.ignoreFocusOut = true;
      quickPick.buttons = summary.diffPreview ? [diffButton, settingsButton] : [settingsButton];

      let settled = false;
      const finish = (response: RequestPermissionResponse) => {
        if (settled) {
          return;
        }
        settled = true;
        this.pending.delete(requestId);
        quickPick.hide();
        quickPick.dispose();
        resolve(response);
      };

      this.pending.set(requestId, { sessionId, request, quickPick, resolve: finish });

      quickPick.onDidAccept(() => {
        const selection = quickPick.selectedItems[0];
        if (!selection) {
          return;
        }
        finish({
          outcome: { outcome: 'selected', optionId: selection.optionId },
        });
      });

      quickPick.onDidHide(() => {
        finish({ outcome: { outcome: 'cancelled' } });
      });

      quickPick.onDidTriggerButton(async (button) => {
        if (button === settingsButton) {
          await vscode.commands.executeCommand(
            'workbench.action.openSettings',
            'acpNakedev.autoApprovePermissions',
          );
          return;
        }
        if (button === diffButton && summary.diffPreview) {
          const doc = await vscode.workspace.openTextDocument({
            content: summary.diffPreview,
            language: 'diff',
          });
          await vscode.window.showTextDocument(doc, { preview: true, preserveFocus: true });
        }
      });

      quickPick.show();
    });
  }

  private emit(request: PermissionRequestView | null): void {
    for (const listener of this.listeners) {
      listener(request);
    }
  }
}
