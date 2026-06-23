import * as vscode from 'vscode';
import type { RequestPermissionRequest, RequestPermissionResponse } from '@agentclientprotocol/sdk';
import { log } from '../utils/logger';

interface PendingPermission {
  sessionId: string;
  resolve: (response: RequestPermissionResponse) => void;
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
      lines.push(`File: ${block.path}`);
      if (block.oldText) {
        lines.push('--- before');
        lines.push(block.oldText.slice(0, 2000));
      }
      if (block.newText) {
        lines.push('+++ after');
        lines.push(block.newText.slice(0, 2000));
      }
    }
  }
  return lines.length ? lines.join('\n') : undefined;
}

export class PermissionHandler {
  private pending = new Map<number, PendingPermission>();
  private nextId = 1;

  cancelPendingForSession(sessionId: string): number {
    let cancelled = 0;
    for (const [id, pending] of this.pending) {
      if (pending.sessionId !== sessionId) {
        continue;
      }
      pending.resolve({ outcome: { outcome: 'cancelled' } });
      this.pending.delete(id);
      cancelled++;
    }
    if (cancelled) {
      log(`Cancelled ${cancelled} pending permission(s) for session ${sessionId.slice(0, 8)}`);
    }
    return cancelled;
  }

  async requestPermission(params: RequestPermissionRequest): Promise<RequestPermissionResponse> {
    const config = vscode.workspace.getConfiguration('hermes');
    const autoApprove = config.get<boolean>('autoApprovePermissions', false);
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
        description: option.kind,
        optionId: option.optionId,
      };
    });

    const diffPreview = extractDiffPreview(params);
    if (diffPreview) {
      const doc = await vscode.workspace.openTextDocument({
        content: diffPreview,
        language: 'diff',
      });
      await vscode.window.showTextDocument(doc, { preview: true, preserveFocus: true });
    }

    const requestId = this.nextId++;
    return new Promise<RequestPermissionResponse>((resolve) => {
      this.pending.set(requestId, { sessionId, resolve });

      void vscode.window
        .showQuickPick(items, {
          placeHolder: title,
          title: 'Agent Permission Request',
          ignoreFocusOut: true,
        })
        .then((selection) => {
          const pending = this.pending.get(requestId);
          if (!pending) {
            return;
          }
          this.pending.delete(requestId);

          if (!selection) {
            resolve({ outcome: { outcome: 'cancelled' } });
            return;
          }

          resolve({
            outcome: { outcome: 'selected', optionId: selection.optionId },
          });
        });
    });
  }
}
