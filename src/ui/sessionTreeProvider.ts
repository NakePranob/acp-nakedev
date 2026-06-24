import * as vscode from 'vscode';
import type { SessionInfo as ListedSessionInfo } from '@agentclientprotocol/sdk';
import { AcpSessionManager } from '../core/sessionManager';
import { SessionHistoryStore, type PersistedSessionEntry } from '../core/sessionHistory';
import { getActiveAgentDisplayName } from '../core/agent/registry';
import { Commands } from '../constants';
import { logError } from '../utils/logger';

class ConnectionTreeItem extends vscode.TreeItem {
  constructor(connected: boolean, agentName: string) {
    super(agentName, vscode.TreeItemCollapsibleState.None);
    this.contextValue = connected ? 'acp-connected' : 'acp-disconnected';
    this.iconPath = new vscode.ThemeIcon(
      connected ? 'circle-filled' : 'circle-outline',
      connected ? new vscode.ThemeColor('testing.iconPassed') : undefined,
    );
    this.description = connected ? 'connected' : 'offline';
    this.command = connected
      ? { command: Commands.disconnect, title: 'Disconnect' }
      : { command: Commands.connect, title: 'Connect' };
  }
}

class SectionTreeItem extends vscode.TreeItem {
  constructor(
    label: string,
    public readonly section: 'sessions' | 'settings',
  ) {
    super(label, vscode.TreeItemCollapsibleState.Expanded);
    this.contextValue = `section-${section}`;
  }
}

export class SessionTreeItem extends vscode.TreeItem {
  constructor(
    public readonly sessionId: string,
    label: string,
    description: string | undefined,
    tooltip: string,
    public readonly source: 'agent' | 'local',
    isActive: boolean,
  ) {
    super(label, vscode.TreeItemCollapsibleState.None);
    this.contextValue = source === 'local' ? 'session-local' : 'session-agent';
    this.description = description;
    this.tooltip = tooltip;
    this.iconPath = isActive
      ? new vscode.ThemeIcon('circle-filled', new vscode.ThemeColor('testing.iconPassed'))
      : new vscode.ThemeIcon('comment-discussion');
    this.command = {
      command: Commands.openSession,
      title: 'Open Session',
      arguments: [sessionId],
    };
  }
}

class InfoTreeItem extends vscode.TreeItem {
  constructor(
    label: string,
    icon: string,
    public readonly action?: vscode.Command,
  ) {
    super(label, vscode.TreeItemCollapsibleState.None);
    this.iconPath = new vscode.ThemeIcon(icon);
    this.command = action;
  }
}

class SettingsTreeItem extends vscode.TreeItem {
  constructor() {
    super('Settings', vscode.TreeItemCollapsibleState.None);
    this.iconPath = new vscode.ThemeIcon('settings-gear');
    this.command = { command: Commands.openSettings, title: 'ACP Settings' };
  }
}

type TreeNode = ConnectionTreeItem | SectionTreeItem | SessionTreeItem | InfoTreeItem | SettingsTreeItem;

export class SessionTreeProvider implements vscode.TreeDataProvider<TreeNode> {
  private readonly onDidChangeTreeDataEmitter = new vscode.EventEmitter<TreeNode | undefined>();
  readonly onDidChangeTreeData = this.onDidChangeTreeDataEmitter.event;

  private agentSessions: ListedSessionInfo[] = [];
  private nextCursor: string | null = null;
  private listState: 'idle' | 'loading' | 'ready' | 'error' = 'idle';
  private listError = '';

  constructor(
    private readonly sessionManager: AcpSessionManager,
    private readonly historyStore: SessionHistoryStore,
    private readonly workspaceCwd: () => string | undefined,
  ) {
    this.sessionManager.onDidChange(() => this.refresh());
    this.historyStore.onDidChange(() => this.refresh());
  }

  refresh(): void {
    this.onDidChangeTreeDataEmitter.fire(undefined);
  }

  invalidateList(): void {
    this.listState = 'idle';
    this.agentSessions = [];
    this.nextCursor = null;
    this.refresh();
  }

  async loadMore(): Promise<void> {
    if (!this.nextCursor || this.listState === 'loading') {
      return;
    }
    await this.fetchSessions(this.nextCursor);
  }

  getTreeItem(element: TreeNode): vscode.TreeItem {
    return element;
  }

  async getChildren(element?: TreeNode): Promise<TreeNode[]> {
    if (!element) {
      return [
        new ConnectionTreeItem(this.sessionManager.isConnected(), getActiveAgentDisplayName()),
        new SectionTreeItem('Sessions', 'sessions'),
        new SettingsTreeItem(),
      ];
    }

    if (element instanceof SectionTreeItem && element.section === 'sessions') {
      return this.getSessionChildren();
    }

    return [];
  }

  private async getSessionChildren(): Promise<TreeNode[]> {
    const activeId = this.sessionManager.getSession()?.sessionId;
    const cwd = this.workspaceCwd();
    const caps = this.sessionManager.getCapabilities();

    if (caps.list && this.sessionManager.isConnected()) {
      if (this.listState === 'idle' || this.listState === 'error') {
        void this.fetchSessions();
      }
      if (this.listState === 'loading') {
        return [new InfoTreeItem('Loading sessions…', 'loading~spin')];
      }
      if (this.listState === 'error') {
        return [
          new InfoTreeItem(this.listError || 'Failed to load sessions', 'warning', {
            command: Commands.refreshSessions,
            title: 'Retry',
          }),
        ];
      }

      const nodes: TreeNode[] = this.agentSessions.map((session) =>
        this.toSessionItem(session, activeId, 'agent'),
      );

      if (nodes.length === 0) {
        nodes.push(new InfoTreeItem('No sessions from agent', 'inbox'));
      }

      if (this.nextCursor) {
        nodes.push(
          new InfoTreeItem('Load more…', 'chevron-down', {
            command: Commands.loadMoreSessions,
            title: 'Load more sessions',
          }),
        );
      }

      return nodes;
    }

    const local = this.sessionManager.listLocalSessions(cwd);
    if (local.length === 0) {
      return [
        new InfoTreeItem('No saved sessions', 'inbox'),
        new InfoTreeItem('New session', 'add', {
          command: Commands.newSession,
          title: 'New Session',
        }),
      ];
    }

    return local.map((entry) => this.toLocalItem(entry, activeId));
  }

  private toSessionItem(
    session: ListedSessionInfo,
    activeId: string | undefined,
    source: 'agent' | 'local',
  ): SessionTreeItem {
    const label = session.title?.trim() || shortId(session.sessionId);
    return new SessionTreeItem(
      session.sessionId,
      label,
      relativeTime(session.updatedAt ?? undefined),
      [
        label,
        `Session ${shortId(session.sessionId)}`,
        session.updatedAt ? `Updated ${relativeTime(session.updatedAt)}` : 'Recent agent session',
      ].join('\n'),
      source,
      session.sessionId === activeId,
    );
  }

  private toLocalItem(entry: PersistedSessionEntry, activeId: string | undefined): SessionTreeItem {
    const label =
      entry.title?.trim() ||
      entry.firstPrompt?.trim()?.slice(0, 48) ||
      shortId(entry.sessionId);
    return new SessionTreeItem(
      entry.sessionId,
      label,
      relativeTime(entry.lastActiveAt),
      [
        label,
        `Session ${shortId(entry.sessionId)}`,
        entry.firstPrompt ? `Started with: ${entry.firstPrompt.trim().slice(0, 120)}` : '',
        entry.lastActiveAt ? `Last active ${relativeTime(entry.lastActiveAt)}` : '',
      ]
        .filter(Boolean)
        .join('\n'),
      'local',
      entry.sessionId === activeId,
    );
  }

  private async fetchSessions(cursor?: string): Promise<void> {
    this.listState = 'loading';
    this.refresh();
    try {
      const result = await this.sessionManager.listSessions({ cwd: this.workspaceCwd(), cursor });
      this.agentSessions = cursor ? [...this.agentSessions, ...result.sessions] : result.sessions;
      this.nextCursor = result.nextCursor ?? null;
      this.listState = 'ready';
      this.listError = '';
    } catch (error) {
      logError('listSessions failed', error);
      this.listState = 'error';
      this.listError = error instanceof Error ? error.message : String(error);
    } finally {
      this.refresh();
    }
  }

  dispose(): void {
    this.onDidChangeTreeDataEmitter.dispose();
  }
}

function shortId(id: string): string {
  return id.length <= 12 ? id : `${id.slice(0, 8)}…`;
}

function relativeTime(iso?: string): string | undefined {
  if (!iso) {
    return undefined;
  }
  const timestamp = Date.parse(iso);
  if (Number.isNaN(timestamp)) {
    return undefined;
  }
  const diff = Date.now() - timestamp;
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) {
    return 'just now';
  }
  if (minutes < 60) {
    return `${minutes}m ago`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return `${hours}h ago`;
  }
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}
