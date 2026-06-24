import * as path from 'node:path';
import { readFileSync } from 'node:fs';
import * as vscode from 'vscode';
import type { SessionConfigOption, SessionNotification } from '@agentclientprotocol/sdk';
import {
  createAttachmentFromUri,
  createImageAttachment,
  type AttachmentKind,
  type PendingAttachment,
} from '../core/attachments';
import { openMcpConfig } from '../core/mcpInfo';
import { listContextFiles } from '../core/promptBuilder';
import { AcpSessionManager } from '../core/sessionManager';
import { showAgentsMenu } from './agentsMenu';
import { SessionUpdateHandler } from '../handlers/sessionUpdate';
import { Commands, ContextKeys, Views } from '../constants';
import { log, logError } from '../utils/logger';
import { getShowThoughts } from '../core/extensionConfig';
import { isSafeExternalUrl } from '../utils/safeUrl';
import { isSystemSlashCommand } from '../utils/systemCommands';
import { renderMarkdown } from './markdown';
import type { PermissionRequestView } from '../handlers/permission';
import { ChangesReviewPanel, type ReviewedChange } from './changesReviewPanel';
import { highlightLines } from './syntaxHighlighter';

interface ToolState {
  title: string;
  status: string;
  kind?: string;
}

function replaceFirst(source: string, search: string, replacement: string): string {
  if (!search) {
    return source;
  }
  const index = source.indexOf(search);
  if (index === -1) {
    return source;
  }
  return source.slice(0, index) + replacement + source.slice(index + search.length);
}

export class ChatPanelProvider implements vscode.WebviewViewProvider {
  public static readonly viewType = Views.chat;
  private static readonly replayableMessageTypes = new Set([
    'clear',
    'replay-user',
    'replay-assistant-chunk',
    'replay-assistant-finalize',
    'user',
    'turn-start',
    'turn-end',
    'assistant-chunk',
    'assistant-finalize',
    'thought-update',
    'assistant-image',
    'assistant-link',
    'tool-upsert',
    'plan-update',
    'plan-removed',
    'error',
    'system-banner',
    'system-banner-clear',
    'permission-state',
  ]);

  private view: vscode.WebviewView | undefined;
  private assistantBuffer = '';
  private thoughtBuffer = '';
  private toolStates = new Map<string, ToolState>();
  private turnActive = false;
  private replayMode = false;
  private replayAssistantBuffer = '';
  private pendingAttachments: PendingAttachment[] = [];
  private uiEventLog: unknown[] = [];
  private replayingUiState = false;
  private diffSnapshotUris = new Map<string, vscode.Uri>();
  private reviewPanel: ChangesReviewPanel | null = null;

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly sessionManager: AcpSessionManager,
    private readonly sessionUpdateHandler: SessionUpdateHandler,
  ) {
    this.sessionUpdateHandler.addListener((update) => this.handleSessionUpdate(update));
    this.sessionManager.addPermissionListener(() => this.syncPendingPermissions());
    this.sessionManager.onDidChange(() => {
      void vscode.commands.executeCommand(
        'setContext',
        ContextKeys.canDeleteSession,
        this.sessionManager.getCapabilities().delete,
      );
      this.postConfig();
      this.postState();
    });
  }

  resolveWebviewView(
    webviewView: vscode.WebviewView,
    _context: vscode.WebviewViewResolveContext,
    _token: vscode.CancellationToken,
  ): void {
    this.view = webviewView;

    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [
        vscode.Uri.joinPath(this.extensionUri, 'media'),
        vscode.Uri.joinPath(this.extensionUri, 'resources'),
      ],
    };

    webviewView.webview.html = this.getHtml(webviewView.webview);
    this.postState();
    this.postConfig();
    this.postAttachments();

    webviewView.onDidDispose(() => {
      if (this.view === webviewView) {
        this.view = undefined;
      }
    });

    webviewView.webview.onDidReceiveMessage(async (message) => {
      try {
        switch (message.type) {
          case 'ready':
            this.rehydrateWebview();
            this.postState();
            this.postConfig();
            this.postAttachments();
            this.syncPendingPermissions();
            break;
          case 'send':
            await this.handleSend(String(message.text ?? ''));
            break;
          case 'cancel':
            await this.sessionManager.cancelTurn();
            this.postState();
            break;
          case 'set-mode':
            await this.sessionManager.setMode(String(message.value));
            this.postConfig();
            break;
          case 'set-provider':
            await this.sessionManager.setProvider(String(message.value));
            this.postConfig();
            break;
          case 'set-model':
            await this.sessionManager.setModel(String(message.value));
            this.postConfig();
            break;
          case 'attach-image':
            if (message.mimeType && message.data) {
              this.pendingAttachments.push(
                createImageAttachment(String(message.mimeType), String(message.data)),
              );
              this.postAttachments();
            }
            break;
          case 'pick-attach':
            await this.pickAttachment(String(message.kind ?? 'binary-file') as AttachmentKind);
            break;
          case 'session-clear-local':
            await this.sessionManager.clearLocalSessionHistory();
            await this.refreshSessionList({ reset: true });
            break;
          case 'remove-attachment': {
            const removeId = String(message.id ?? '');
            const index = Number(message.index);
            if (removeId) {
              this.pendingAttachments = this.pendingAttachments.filter((a) => a.id !== removeId);
            } else if (index >= 0 && index < this.pendingAttachments.length) {
              this.pendingAttachments.splice(index, 1);
            }
            this.postAttachments();
            break;
          }
          case 'connect':
            await vscode.commands.executeCommand(Commands.connect);
            break;
          case 'disconnect':
            await vscode.commands.executeCommand(Commands.disconnect);
            break;
          case 'logout':
            await vscode.commands.executeCommand(Commands.logout);
            break;
          case 'request-session-list':
            await this.refreshSessionList({
              reset: Boolean(message.reset),
              loadMore: Boolean(message.loadMore),
            });
            break;
          case 'session-open':
            await this.handleSessionOpen(String(message.sessionId ?? ''));
            break;
          case 'session-fork':
            await vscode.commands.executeCommand(Commands.forkSession);
            break;
          case 'session-delete':
            await vscode.commands.executeCommand(Commands.deleteSession, String(message.sessionId ?? ''));
            break;
          case 'manage-agents':
            await showAgentsMenu();
            this.postConfig();
            break;
          case 'open-mcp-config':
            await openMcpConfig(message.source === 'forwarded' ? 'forwarded' : 'hermes');
            break;
          case 'new-session':
            await vscode.commands.executeCommand(Commands.newSession);
            break;
          case 'pick-session':
            await this.refreshSessionList({ reset: true });
            this.postMessage({ type: 'open-session-popover' });
            break;
          case 'switch-agent':
            await vscode.commands.executeCommand(
              Commands.switchAgentById,
              String(message.agentId ?? ''),
            );
            break;
          case 'insert-tool':
            this.postMessage({ type: 'insert-text', text: String(message.text ?? '') });
            break;
          case 'request-context-files':
            this.postMessage({
              type: 'context-files',
              files: await listContextFiles(),
            });
            break;
          case 'pick-context':
            await this.pickContextFile();
            break;
          case 'open-link': {
            const href = String(message.href ?? '');
            if (href && isSafeExternalUrl(href)) {
              await vscode.env.openExternal(vscode.Uri.parse(href));
            }
            break;
          }
          case 'permission-select':
            this.sessionManager.resolvePermissionRequest(
              Number(message.requestId),
              String(message.optionId ?? ''),
            );
            this.syncPendingPermissions();
            break;
          case 'permission-cancel':
            this.sessionManager.resolvePermissionRequest(Number(message.requestId));
            this.syncPendingPermissions();
            break;
          case 'permission-open-diff':
            await this.sessionManager.openPermissionDiff(Number(message.requestId));
            break;
          case 'permission-settings':
            await vscode.commands.executeCommand(
              'workbench.action.openSettings',
              'acpNakedev.autoApprovePermissions',
            );
            break;
          case 'change-open-file':
            await this.openChangedFile(String(message.path ?? ''));
            break;
          case 'change-open-diff':
            await this.openChangeDiff(
              String(message.path ?? ''),
              String(message.oldText ?? ''),
              String(message.newText ?? ''),
            );
            break;
          case 'changes-review-all':
            await this.openChangesReviewPanel(
              Array.isArray(message.changes)
                ? message.changes.map((entry: unknown) => ({
                    path: String((entry as { path?: string }).path ?? ''),
                    oldText: String((entry as { oldText?: string }).oldText ?? ''),
                    newText: String((entry as { newText?: string }).newText ?? ''),
                    addedLines: Number((entry as { addedLines?: number }).addedLines ?? 0),
                    removedLines: Number((entry as { removedLines?: number }).removedLines ?? 0),
                    undone: Boolean((entry as { undone?: boolean }).undone),
                  }))
                : [],
            );
            break;
          case 'change-reject':
            await this.rejectChange(String(message.path ?? ''), String(message.oldText ?? ''));
            break;
          case 'change-undo-file':
            await this.rejectSingleChange(
              String(message.path ?? ''),
              String(message.oldText ?? ''),
            );
            break;
          case 'changes-undo':
            await this.rejectAllChanges(
              Array.isArray(message.changes)
                ? message.changes.map((entry: unknown) => ({
                    path: String((entry as { path?: string }).path ?? ''),
                    oldText: String((entry as { oldText?: string }).oldText ?? ''),
                  }))
                : [],
            );
            break;
          case 'copy-text':
            await vscode.env.clipboard.writeText(String(message.text ?? ''));
            break;
          case 'error-action':
            await this.handleErrorAction(String(message.action ?? ''));
            break;
        }
      } catch (error) {
        logError('Webview message failed', error);
        this.postMessage({
          type: 'error',
          text: error instanceof Error ? error.message : String(error),
        });
      }
    });
  }

  beginReplay(): void {
    this.replayMode = true;
    this.replayAssistantBuffer = '';
    this.postMessage({ type: 'clear' });
  }

  finishReplay(): void {
    this.finalizeReplayAssistant();
    this.replayMode = false;
  }

  private finalizeReplayAssistant(): void {
    if (!this.replayAssistantBuffer.trim()) {
      return;
    }
    this.postMessage({
      type: 'replay-assistant-finalize',
      html: renderMarkdown(this.replayAssistantBuffer),
    });
    this.replayAssistantBuffer = '';
  }

  notifyConnected(): void {
    this.clearSystemBanner();
    this.postConfig();
    this.postState();
  }

  notifyDisconnected(): void {
    this.showSystemBanner('status', 'Agent disconnected', 'Reconnect to continue this session.');
    this.postConfig();
    this.postState();
  }

  async onAgentSwitched(): Promise<void> {
    this.showSystemBanner('info', 'Switching agent', 'Restoring the active session context.');
    this.postConfig();
    this.postState();

    const session = this.sessionManager.getSession();
    if (!session?.sessionId) {
      this.replayMode = false;
      this.postMessage({ type: 'clear' });
      this.showSystemBanner('success', 'Agent ready', 'Started a fresh workspace context.');
      return;
    }

    this.beginReplay();
    try {
      await this.sessionManager.resumeStashedSession();
      this.postConfig();
      this.postState();
      this.finishReplay();
      this.showSystemBanner(
        'success',
        'Session restored',
        `${session.title ?? session.sessionId.slice(0, 8)} is ready on ${this.sessionManager.getUiConfig().agentName}.`,
      );
    } catch (error) {
      this.replayMode = false;
      logError('Resume session after agent switch failed', error);
      this.showSystemBanner(
        'warning',
        'Could not restore previous session',
        'You can start a new chat or reconnect and try again.',
      );
      this.postMessage({
        type: 'error',
        text: error instanceof Error ? error.message : String(error),
      });
    }
  }

  notifyAgentSwitch(): void {
    void this.onAgentSwitched();
  }

  notifyNewSession(): void {
    this.replayMode = false;
    this.postMessage({ type: 'clear' });
    this.showSystemBanner('success', 'New session started', 'You are working in a fresh chat.');
    this.postConfig();
    this.postState();
    void this.refreshSessionList({ reset: true });
  }

  notifySessionOpened(): void {
    this.finishReplay();
    const session = this.sessionManager.getSession();
    this.showSystemBanner(
      'success',
      'Session loaded',
      session?.title ?? session?.sessionId?.slice(0, 8) ?? 'Active session restored.',
    );
    this.postConfig();
    this.postState();
  }

  openSessionPopover(): void {
    void this.refreshSessionList({ reset: true });
    this.postMessage({ type: 'open-session-popover' });
  }

  async refreshSessionList(options?: { reset?: boolean; loadMore?: boolean }): Promise<void> {
    const state = await this.sessionManager.getSessionPickerState(options);
    this.postMessage({ type: 'session-list', ...state });
  }

  private async handleSessionOpen(sessionId: string): Promise<void> {
    if (!sessionId) {
      return;
    }
    await vscode.commands.executeCommand(Commands.openSession, sessionId);
  }

  private postAttachments(): void {
    this.postMessage({
      type: 'attachments',
      items: this.pendingAttachments.map((item) => ({
        id: item.id,
        kind: item.kind,
        label: item.label,
        mimeType: item.mimeType,
        path: item.path,
        data: item.kind === 'image' ? item.data : undefined,
        size: item.size,
      })),
    });
  }

  private resolveAttachmentCwd(): string {
    try {
      return this.sessionManager.getAgentConfig().cwd ?? this.defaultCwd();
    } catch {
      return this.defaultCwd();
    }
  }

  private defaultCwd(): string {
    return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '';
  }

  private async pickAttachment(kind: AttachmentKind): Promise<void> {
    const cwd = this.resolveAttachmentCwd();

    const filters: Record<string, string[]> = {};
    if (kind === 'image') {
      filters.Images = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg'];
    } else if (kind === 'audio') {
      filters.Audio = ['mp3', 'wav', 'ogg', 'm4a', 'aac', 'flac'];
    } else if (kind === 'text-file') {
      filters['Text & code'] = [
        'ts', 'tsx', 'js', 'jsx', 'json', 'md', 'txt', 'py', 'go', 'rs', 'yaml', 'yml', 'css', 'html',
      ];
    }

    const uris = await vscode.window.showOpenDialog({
      canSelectMany: kind === 'text-file',
      openLabel: 'Attach',
      filters: Object.keys(filters).length ? filters : undefined,
    });
    if (!uris?.length) {
      return;
    }

    for (const uri of uris) {
      try {
        const attachment = await createAttachmentFromUri(uri, cwd, kind);
        this.pendingAttachments.push(attachment);
      } catch (error) {
        logError('Failed to attach file', error);
      }
    }
    this.postAttachments();
  }

  private async pickContextFile(): Promise<void> {
    const files = await listContextFiles();
    const picked = await vscode.window.showQuickPick(files, {
      placeHolder: 'Attach file as @context',
      matchOnDescription: true,
    });
    if (picked) {
      this.postMessage({ type: 'insert-context', path: picked });
      try {
        const cwd = this.resolveAttachmentCwd();
        const uri = vscode.Uri.file(path.isAbsolute(picked) ? picked : path.join(cwd, picked));
        const attachment = await createAttachmentFromUri(uri, cwd, 'text-file');
        this.pendingAttachments.push(attachment);
        this.postAttachments();
      } catch {
        // @-reference still works from prompt text
      }
    }
  }

  private async handleSend(text: string): Promise<void> {
    const trimmed = text.trim();
    const hasAttachments = this.pendingAttachments.length > 0;
    if (!trimmed && !hasAttachments) {
      return;
    }
    if (this.sessionManager.isTurnInProgress() || this.turnActive) {
      this.showSystemBanner(
        'info',
        'Turn in progress',
        'Wait for the current response to finish before retrying or sending another message.',
      );
      this.postState();
      this.postConfig();
      return;
    }

    this.beginTurn();
    if (!isSystemSlashCommand(trimmed) && trimmed) {
      this.postMessage({ type: 'user', text: trimmed });
    } else if (hasAttachments && !trimmed) {
      const labels = this.pendingAttachments.map((a) => a.label).join(', ');
      this.postMessage({ type: 'user', text: `Attached: ${labels}` });
    }

    try {
      if (!this.sessionManager.isConnected()) {
        this.showSystemBanner('info', 'Connecting agent', 'Preparing the active agent and session.');
        await this.sessionManager.connect();
      } else if (!this.sessionManager.getSession()) {
        this.showSystemBanner('info', 'Creating session', 'Preparing a fresh session for this workspace.');
        await this.sessionManager.newSession();
        this.notifyNewSession();
      }
      this.postConfig();

      this.replayMode = false;

      await this.sessionManager.sendPrompt(trimmed, this.pendingAttachments);
      this.pendingAttachments = [];
      this.postAttachments();
      this.clearSystemBanner();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.postMessage({ type: 'error', text: message });
      this.showSystemBanner('warning', 'Turn failed', message);
      logError('sendPrompt failed', error);
    } finally {
      this.endTurn();
      this.postState();
      this.postConfig();
    }
  }

  private beginTurn(): void {
    this.turnActive = true;
    this.assistantBuffer = '';
    this.thoughtBuffer = '';
    this.toolStates.clear();
    this.postMessage({ type: 'turn-start' });
    this.postState();
  }

  private endTurn(): void {
    if (!this.turnActive) {
      return;
    }
    if (this.assistantBuffer.trim()) {
      this.postMessage({
        type: 'assistant-finalize',
        html: renderMarkdown(this.assistantBuffer),
      });
    }
    this.postMessage({ type: 'turn-end' });
    this.turnActive = false;
    this.assistantBuffer = '';
    this.thoughtBuffer = '';
    this.toolStates.clear();
  }

  private handleSessionUpdate(notification: SessionNotification): void {
    const activeSessionId = this.sessionManager.getSession()?.sessionId;
    if (activeSessionId && notification.sessionId !== activeSessionId) {
      return;
    }

    const update = notification.update as Record<string, unknown>;
    const kind = String(update.sessionUpdate ?? '');

    switch (kind) {
      case 'agent_message_chunk': {
        const content = update.content as {
          type?: string;
          text?: string;
          uri?: string;
          mimeType?: string;
          data?: string;
          name?: string;
        } | undefined;
        if (!content) {
          break;
        }
        if (content.type === 'text' && content.text) {
          if (this.replayMode) {
            this.replayAssistantBuffer += content.text;
            this.postMessage({
              type: 'replay-assistant-chunk',
              text: content.text,
              html: renderMarkdown(this.replayAssistantBuffer),
            });
          } else {
            this.assistantBuffer += content.text;
            this.postMessage({
              type: 'assistant-chunk',
              delta: content.text,
              streaming: true,
              html: renderMarkdown(this.assistantBuffer),
            });
          }
        } else if (content.type === 'image' && content.data) {
          this.postMessage({
            type: 'assistant-image',
            mimeType: content.mimeType ?? 'image/png',
            data: content.data,
          });
        } else if (content.type === 'resource_link') {
          this.postMessage({
            type: 'assistant-link',
            name: content.name ?? content.uri ?? 'resource',
            uri: content.uri ?? '',
          });
        }
        break;
      }
      case 'user_message_chunk': {
        const content = update.content as { type?: string; text?: string } | undefined;
        if (content?.type === 'text' && content.text) {
          if (this.replayMode) {
            this.finalizeReplayAssistant();
          }
          this.postMessage({ type: 'replay-user', text: content.text });
        }
        break;
      }
      case 'agent_thought_chunk': {
        const content = update.content as { type?: string; text?: string } | undefined;
        if (content?.type === 'text' && content.text) {
          this.thoughtBuffer += content.text;
          const showThoughts = getShowThoughts();
          if (showThoughts) {
            this.postMessage({ type: 'thought-update', text: this.thoughtBuffer });
          }
        }
        break;
      }
      case 'tool_call': {
        const toolCallId = String(update.toolCallId ?? '');
        const title = String(update.title ?? 'Tool');
        const status = String(update.status ?? 'pending');
        const toolKind = update.kind ? String(update.kind) : undefined;
        this.toolStates.set(toolCallId, { title, status, kind: toolKind });
        this.postMessage({
          type: 'tool-upsert',
          id: toolCallId,
          title,
          status,
          kind: toolKind,
        });
        break;
      }
      case 'tool_call_update': {
        const toolCallId = String(update.toolCallId ?? '');
        const existing = this.toolStates.get(toolCallId);
        const title = String(update.title ?? existing?.title ?? 'Tool');
        const status = String(update.status ?? existing?.status ?? 'updated');
        this.toolStates.set(toolCallId, { title, status, kind: existing?.kind });
        const content = (update.content as Array<{ type?: string; path?: string; oldText?: string; newText?: string }>) ?? [];
        const diffs = content
          .filter((c) => c.type === 'diff' && c.path)
          .map((c) => ({ path: c.path!, oldText: c.oldText ?? '', newText: c.newText ?? '' }));
        this.postMessage({
          type: 'tool-upsert',
          id: toolCallId,
          title,
          status,
          kind: existing?.kind,
          diffs,
        });
        break;
      }
      case 'plan': {
        const entries = (update.entries as Array<{ content?: string; status?: string }>) ?? [];
        this.postMessage({
          type: 'plan-update',
          id: 'plan-main',
          entries: entries.map((entry) => ({
            content: entry.content ?? '',
            status: entry.status ?? 'pending',
          })),
        });
        break;
      }
      case 'plan_removed': {
        this.postMessage({ type: 'plan-removed', id: String(update.planId ?? 'plan-main') });
        break;
      }
      case 'available_commands_update': {
        const commands =
          (update.availableCommands as Array<{ name: string; description: string }>) ?? [];
        this.sessionManager.applyAvailableCommands(notification.sessionId, commands);
        break;
      }
      case 'config_option_update': {
        const options = (update.configOptions as SessionConfigOption[] | null) ?? null;
        this.sessionManager.applyConfigOptions(options);
        this.postConfig();
        break;
      }
      case 'current_mode_update': {
        const modeId = String((update as { currentModeId?: string }).currentModeId ?? '');
        if (modeId) {
          this.sessionManager.applyMode(modeId);
          this.postConfig();
        }
        break;
      }
      case 'session_info_update': {
        const title = String((update as { title?: string }).title ?? '').trim();
        if (title) {
          this.sessionManager.applySessionTitle(title);
        }
        break;
      }
      default:
        log(`session update: ${kind}`);
    }
  }

  private postConfig(): void {
    const ui = this.sessionManager.getUiConfig();
    this.postMessage({
      type: 'config',
      agentId: ui.agentId,
      agentName: ui.agentName,
      agents: ui.agents,
      modes: ui.modes,
      models: ui.models,
      providers: ui.providers,
      commands: ui.commands,
      skills: ui.skills,
      mcpServers: ui.mcpServers,
      features: ui.features,
      modelSummary: ui.modelSummary,
    });
  }

  private postState(): void {
    const connected = this.sessionManager.isConnected();
    const busy = this.sessionManager.isTurnInProgress();
    const cancelling = this.sessionManager.isCancelling();
    const session = this.sessionManager.getSession();

    this.postMessage({
      type: 'state',
      connected,
      busy,
      cancelling,
      crashed: this.sessionManager.isAgentCrashed(),
      sessionId: session?.sessionId?.slice(0, 8) ?? null,
      sessionTitle: session?.title ?? null,
      sessionCwd: session?.cwd ?? this.defaultCwd(),
    });
  }

  showSystemBanner(kind: 'info' | 'success' | 'warning' | 'status', title: string, detail?: string): void {
    this.postMessage({ type: 'system-banner', kind, title, detail: detail ?? '' });
  }

  clearSystemBanner(): void {
    this.postMessage({ type: 'system-banner-clear' });
  }

  private syncPendingPermissions(): void {
    const sessionId = this.sessionManager.getSession()?.sessionId ?? null;
    const requests = this.sessionManager.getPendingPermissionRequests(sessionId);
    this.postMessage({
      type: 'permission-state',
      requests: requests.map((request: PermissionRequestView) => ({
        id: request.id,
        sessionId: request.sessionId,
        title: request.title,
        detail: request.detail,
        hasDiff: Boolean(request.diffPreview),
        changedFiles: request.changedFiles,
        addedLines: request.addedLines,
        removedLines: request.removedLines,
        options: request.options,
      })),
    });
    if (requests.length > 0) {
      this.clearSystemBanner();
    } else if (!this.sessionManager.isTurnInProgress()) {
      this.clearSystemBanner();
    }
  }

  private async handleErrorAction(action: string): Promise<void> {
    if (action === 'reconnect') {
      await vscode.commands.executeCommand(Commands.connect);
      return;
    }
    if (action === 'new-session') {
      await vscode.commands.executeCommand(Commands.newSession);
      return;
    }
    if (action === 'show-log') {
      await vscode.commands.executeCommand(Commands.showLog);
      return;
    }
    if (action === 'open-settings') {
      await vscode.commands.executeCommand(Commands.openSettings);
    }
  }

  private async openChangedFile(filePath: string): Promise<void> {
    if (!filePath) {
      return;
    }
    const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(filePath));
    await vscode.window.showTextDocument(doc, { preview: true, preserveFocus: false });
  }

  private async openChangeDiff(filePath: string, oldText: string, newText: string): Promise<void> {
    if (!filePath) {
      return;
    }
    const synthesized = await this.synthesizeFullFileDiff(filePath, oldText, newText);

    if (synthesized) {
      const beforeUri = await this.writeDiffSnapshot(filePath, synthesized.before);
      const rightUri = vscode.Uri.file(filePath);
      await vscode.commands.executeCommand(
        'vscode.diff',
        beforeUri,
        rightUri,
        `Code change: ${path.basename(filePath)}`,
        { preview: true, preserveFocus: false },
      );
      return;
    }

    const left = await vscode.workspace.openTextDocument({ content: oldText, language: 'plaintext' });
    const right = await vscode.workspace.openTextDocument({ content: newText, language: 'plaintext' });
    await vscode.commands.executeCommand(
      'vscode.diff',
      left.uri,
      right.uri,
      `Code change: ${path.basename(filePath)}`,
      { preview: true, preserveFocus: false },
    );
  }

  private async writeDiffSnapshot(filePath: string, content: string): Promise<vscode.Uri> {
    const existing = this.diffSnapshotUris.get(filePath);
    if (existing) {
      try {
        await vscode.workspace.fs.delete(existing);
      } catch {
        // Ignore stale snapshot cleanup failures.
      }
    }

    const parsed = path.parse(filePath);
    const snapshotName = `.${parsed.name}.acp-before${parsed.ext || '.txt'}`;
    const snapshotUri = vscode.Uri.file(path.join(parsed.dir, snapshotName));
    await vscode.workspace.fs.writeFile(snapshotUri, Buffer.from(content, 'utf-8'));
    this.diffSnapshotUris.set(filePath, snapshotUri);
    return snapshotUri;
  }

  private async synthesizeFullFileDiff(
    filePath: string,
    oldText: string,
    newText: string,
  ): Promise<{ before: string; after: string } | null> {
    try {
      const currentDoc = await vscode.workspace.openTextDocument(vscode.Uri.file(filePath));
      const current = currentDoc.getText();

      if (newText && current.includes(newText)) {
        return {
          before: replaceFirst(current, newText, oldText),
          after: current,
        };
      }

      if (oldText && current.includes(oldText)) {
        return {
          before: current,
          after: replaceFirst(current, oldText, newText),
        };
      }

      return null;
    } catch {
      return null;
    }
  }

  private async detectLanguageForPath(filePath: string): Promise<string> {
    try {
      const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(filePath));
      return doc.languageId || 'plaintext';
    } catch {
      return 'plaintext';
    }
  }

  private async rejectChange(filePath: string, oldText: string): Promise<void> {
    if (!filePath) {
      return;
    }
    await vscode.workspace.fs.writeFile(vscode.Uri.file(filePath), Buffer.from(oldText, 'utf-8'));
    this.showSystemBanner('status', 'Change rejected', `${filePath} was restored from the captured previous content.`);
    await this.openChangedFile(filePath);
  }

  private async rejectSingleChange(filePath: string, oldText: string): Promise<void> {
    if (!filePath) {
      return;
    }
    await vscode.workspace.fs.writeFile(vscode.Uri.file(filePath), Buffer.from(oldText, 'utf-8'));
    this.postMessage({ type: 'changes-undone', paths: [filePath] });
    this.showSystemBanner('status', 'File undone', `${filePath} was restored from the captured previous content.`);
    await this.openChangedFile(filePath);
  }

  private async rejectAllChanges(changes: Array<{ path: string; oldText: string }>): Promise<void> {
    const valid = changes.filter((change) => change.path);
    if (!valid.length) {
      return;
    }

    for (const change of valid) {
      await vscode.workspace.fs.writeFile(
        vscode.Uri.file(change.path),
        Buffer.from(change.oldText, 'utf-8'),
      );
    }

    this.postMessage({ type: 'changes-undone', paths: valid.map((change) => change.path) });
    this.showSystemBanner(
      'status',
      'Changes undone',
      `${valid.length} file${valid.length === 1 ? '' : 's'} restored from the captured previous content.`,
    );

    await this.openChangedFile(valid[0].path);
  }

  private async openChangesReviewPanel(changes: ReviewedChange[]): Promise<void> {
    const valid = changes.filter((change) => change.path);
    if (!valid.length) {
      return;
    }
    const highlighted = await Promise.all(
      valid.map(async (change) => {
        const languageId = await this.detectLanguageForPath(change.path);
        return {
          ...change,
          languageId,
          oldHighlightedLines: await highlightLines(change.oldText, languageId),
          newHighlightedLines: await highlightLines(change.newText, languageId),
        };
      }),
    );
    this.reviewPanel = ChangesReviewPanel.createOrShow(
      this.extensionUri,
      'Code changes',
      highlighted,
      {
        onOpenDiff: async (change) => this.openChangeDiff(change.path, change.oldText, change.newText),
        onOpenFile: async (filePath) => this.openChangedFile(filePath),
        onUndoFile: async (change) => this.rejectSingleChange(change.path, change.oldText),
      },
    );
  }

  private postMessage(payload: unknown): void {
    if (
      this.reviewPanel &&
      payload &&
      typeof payload === 'object' &&
      (payload as { type?: string }).type === 'changes-undone'
    ) {
      this.reviewPanel.markUndone(
        Array.isArray((payload as { paths?: unknown[] }).paths)
          ? (payload as { paths: unknown[] }).paths.map((item) => String(item))
          : [],
      );
    }
    this.recordUiMessage(payload);
    void this.view?.webview.postMessage(payload);
  }

  private recordUiMessage(payload: unknown): void {
    if (this.replayingUiState) {
      return;
    }
    const type =
      payload && typeof payload === 'object' && 'type' in payload
        ? String((payload as { type?: string }).type ?? '')
        : '';
    if (!ChatPanelProvider.replayableMessageTypes.has(type)) {
      return;
    }
    if (type === 'clear') {
      this.uiEventLog = [this.clonePayload(payload)];
      return;
    }
    this.uiEventLog.push(this.clonePayload(payload));
  }

  private rehydrateWebview(): void {
    if (!this.uiEventLog.length) {
      return;
    }
    this.replayingUiState = true;
    try {
      void this.view?.webview.postMessage({ type: 'clear' });
      for (const event of this.uiEventLog) {
        void this.view?.webview.postMessage(this.clonePayload(event));
      }
    } finally {
      this.replayingUiState = false;
    }
  }

  private clonePayload<T>(payload: T): T {
    return JSON.parse(JSON.stringify(payload)) as T;
  }

  private getAttachmentIconsSprite(): string {
    const spritePath = vscode.Uri.joinPath(this.extensionUri, 'media', 'attachment-icons.svg');
    return readFileSync(spritePath.fsPath, 'utf8');
  }

  private getHtml(webview: vscode.Webview): string {
    const styleUri = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, 'media', 'chat.css'));
    const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, 'media', 'chat.js'));
    const iconsSprite = this.getAttachmentIconsSprite();
    const emptyBgUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.extensionUri, 'resources', 'icon-activitybar.svg'),
    );
    const csp = [
      "default-src 'none'",
      `style-src ${webview.cspSource} 'unsafe-inline'`,
      `script-src ${webview.cspSource}`,
      `img-src data: ${webview.cspSource}`,
    ].join('; ');

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="${csp}">
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <link rel="stylesheet" href="${styleUri}">
  <title>ACP Chat</title>
</head>
<body>
  ${iconsSprite}
  <div class="app">
    <header class="chat-header">
      <button id="agent-btn" class="header-btn" type="button" title="Switch agent">
        <span id="agent-name">Agent</span>
      </button>
      <span class="header-sep">·</span>
      <button id="session-btn" class="header-btn" type="button" title="Sessions">
        <span id="session-label">New chat</span>
      </button>
      <button id="connect-btn" class="header-connect hidden" type="button" title="Connect to agent">Connect</button>
      <span id="status-dot" class="status-dot offline" title="Connection status"></span>
    </header>
    <div id="agent-menu" class="popover-menu hidden"></div>
    <div id="session-menu" class="popover-menu session-menu hidden"></div>
    <div id="system-banner" class="system-banner hidden"></div>
    <div id="messages" class="messages" style="--empty-bg: url('${emptyBgUri}')"></div>
    <div id="todo-dock" class="todo-dock hidden">
      <button id="todo-dock-toggle" class="todo-dock-toggle" type="button" aria-expanded="true">
        <span class="todo-dock-title">Current todo</span>
        <span id="todo-dock-meta" class="todo-dock-meta"></span>
      </button>
      <div id="todo-dock-body" class="todo-dock-body"></div>
    </div>
    <div class="composer-shell">
      <div id="suggest-menu" class="suggest-menu hidden"></div>
      <div id="attach-popover" class="popover-panel hidden"></div>
      <div id="tools-popover" class="popover-panel hidden"></div>
      <div id="model-popover" class="popover-panel hidden"></div>
      <div class="composer-card">
        <div id="attachment-preview" class="attachment-preview hidden"></div>
        <textarea id="input" rows="1" placeholder="Message agent — @ files, / commands"></textarea>
        <div class="composer-toolbar">
          <div class="toolbar-left">
            <button id="attach-btn" class="action-btn action-btn-icon" type="button" title="Attach files">
              <svg class="ui-icon" viewBox="0 0 16 16" aria-hidden="true"><use href="#acp-icon-attach"/></svg>
            </button>
            <button id="tools-btn" class="action-btn hidden" type="button" title="Tools & skills">Tools</button>
            <button id="model-btn" class="action-btn hidden" type="button" title="Model & settings">
              <span id="model-btn-label">Model</span> 
            </button>
          </div>
          <div class="toolbar-right">
            <button id="send" class="send-btn" type="button" title="Send (Enter)">↑</button>
          </div>
        </div>
      </div>
    </div>
  </div>
  <script src="${scriptUri}"></script>
</body>
</html>`;
  }
}
