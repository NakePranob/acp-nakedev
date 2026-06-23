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
import { isSafeExternalUrl } from '../utils/safeUrl';
import { isSystemSlashCommand } from '../utils/systemCommands';
import { renderMarkdown } from './markdown';

interface ToolState {
  title: string;
  status: string;
  kind?: string;
}

export class ChatPanelProvider implements vscode.WebviewViewProvider {
  public static readonly viewType = Views.chat;

  private view: vscode.WebviewView | undefined;
  private assistantBuffer = '';
  private thoughtBuffer = '';
  private toolStates = new Map<string, ToolState>();
  private turnActive = false;
  private replayMode = false;
  private replayAssistantBuffer = '';
  private pendingAttachments: PendingAttachment[] = [];

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly sessionManager: AcpSessionManager,
    private readonly sessionUpdateHandler: SessionUpdateHandler,
  ) {
    this.sessionUpdateHandler.addListener((update) => this.handleSessionUpdate(update));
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

    webviewView.webview.onDidReceiveMessage(async (message) => {
      try {
        switch (message.type) {
          case 'ready':
            this.postState();
            this.postConfig();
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
    this.postConfig();
    this.postState();
  }

  notifyDisconnected(): void {
    this.postConfig();
    this.postState();
  }

  async onAgentSwitched(): Promise<void> {
    this.postConfig();
    this.postState();

    const session = this.sessionManager.getSession();
    if (!session?.sessionId) {
      this.replayMode = false;
      this.postMessage({ type: 'clear' });
      return;
    }

    this.beginReplay();
    try {
      await this.sessionManager.resumeStashedSession();
      this.postConfig();
      this.postState();
      this.finishReplay();
    } catch (error) {
      this.replayMode = false;
      logError('Resume session after agent switch failed', error);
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
    this.postConfig();
    this.postState();
    void this.refreshSessionList({ reset: true });
  }

  notifySessionOpened(): void {
    this.finishReplay();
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

    this.beginTurn();
    if (!isSystemSlashCommand(trimmed) && trimmed) {
      this.postMessage({ type: 'user', text: trimmed });
    } else if (hasAttachments && !trimmed) {
      const labels = this.pendingAttachments.map((a) => a.label).join(', ');
      this.postMessage({ type: 'user', text: `Attached: ${labels}` });
    }

    try {
      if (!this.sessionManager.isConnected()) {
        await this.sessionManager.connect();
      } else if (!this.sessionManager.getSession()) {
        await this.sessionManager.newSession();
        this.notifyNewSession();
      }
      this.postConfig();

      this.replayMode = false;

      await this.sessionManager.sendPrompt(trimmed, this.pendingAttachments);
      this.pendingAttachments = [];
      this.postAttachments();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.postMessage({ type: 'error', text: message });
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
            this.postMessage({ type: 'replay-assistant-chunk', text: content.text });
          } else {
            this.assistantBuffer += content.text;
            this.postMessage({
              type: 'assistant-chunk',
              delta: content.text,
              streaming: true,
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
          const showThoughts = vscode.workspace
            .getConfiguration('hermes')
            .get<boolean>('showThoughts', false);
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
    });
  }

  private postMessage(payload: unknown): void {
    void this.view?.webview.postMessage(payload);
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
    <div id="messages" class="messages" style="--empty-bg: url('${emptyBgUri}')"></div>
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
            <button id="cancel" class="icon-btn hidden" type="button" title="Cancel turn">■</button>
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
