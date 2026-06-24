import * as vscode from 'vscode';
import { AcpSessionManager } from './core/sessionManager';
import { SessionHistoryStore } from './core/sessionHistory';
import { SessionUpdateHandler } from './handlers/sessionUpdate';
import { ChatPanelProvider } from './ui/chatPanel';
import { SessionTreeProvider, SessionTreeItem } from './ui/sessionTreeProvider';
import { showSettingsMenu } from './ui/settingsMenu';
import { showAgentsMenu } from './ui/agentsMenu';
import { getAgentRegistry, getActiveAgentDisplayName } from './core/agent/registry';
import { DocumentSyncBridge } from './core/documentSync';
import { CONFIG_SECTION } from './core/extensionConfig';
import { Commands, ContextKeys, EXTENSION_DISPLAY_NAME, Views } from './constants';
import { getLogChannel, log, logError } from './utils/logger';

let sessionManager: AcpSessionManager | undefined;
let chatPanel: ChatPanelProvider | undefined;
let sessionTree: SessionTreeProvider | undefined;

export function activate(context: vscode.ExtensionContext): void {
  const sessionUpdateHandler = new SessionUpdateHandler();
  const historyStore = new SessionHistoryStore(context.workspaceState);
  sessionManager = new AcpSessionManager(sessionUpdateHandler, historyStore);
  chatPanel = new ChatPanelProvider(context.extensionUri, sessionManager, sessionUpdateHandler);

  const workspaceCwd = () => {
    try {
      return sessionManager?.getAgentConfig().cwd;
    } catch {
      return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    }
  };

  sessionTree = new SessionTreeProvider(sessionManager, historyStore, workspaceCwd);

  const documentSync = new DocumentSyncBridge(
    () => sessionManager?.getConnection() ?? null,
    () => sessionManager?.getSession()?.sessionId ?? null,
  );
  documentSync.install(context);

  void vscode.commands.executeCommand('setContext', ContextKeys.connected, false);
  void vscode.commands.executeCommand('setContext', ContextKeys.turnInProgress, false);
  void vscode.commands.executeCommand('setContext', ContextKeys.canDeleteSession, false);

  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(ChatPanelProvider.viewType, chatPanel),
    vscode.window.createTreeView(Views.sessions, { treeDataProvider: sessionTree }),
    vscode.commands.registerCommand(Commands.connect, () => connect()),
    vscode.commands.registerCommand(Commands.disconnect, () => disconnect()),
    vscode.commands.registerCommand(Commands.newSession, () => newSession()),
    vscode.commands.registerCommand(Commands.cancel, () => cancel()),
    vscode.commands.registerCommand(Commands.showLog, () => getLogChannel().show(true)),
    vscode.commands.registerCommand(Commands.openSettings, () => showSettingsMenu()),
    vscode.commands.registerCommand(Commands.refreshSessions, () => sessionTree?.invalidateList()),
    vscode.commands.registerCommand(Commands.loadMoreSessions, () => sessionTree?.loadMore()),
    vscode.commands.registerCommand(Commands.openSession, (sessionId: string) => openSession(sessionId)),
    vscode.commands.registerCommand(Commands.deleteSession, (sessionId?: string) => deleteSession(sessionId)),
    vscode.commands.registerCommand(Commands.copySessionId, (sessionId?: string) => copySessionId(sessionId)),
    vscode.commands.registerCommand(Commands.pickSession, () => pickSession()),
    vscode.commands.registerCommand(Commands.forkSession, () => forkSession()),
    vscode.commands.registerCommand(Commands.switchAgent, () => switchAgent()),
    vscode.commands.registerCommand(Commands.switchAgentById, (agentId: string) =>
      switchAgentById(agentId),
    ),
    vscode.commands.registerCommand(Commands.manageAgents, () => showAgentsMenu()),
    vscode.commands.registerCommand(Commands.logout, () => logout()),
    sessionUpdateHandler,
    historyStore,
    sessionTree,
    { dispose: () => sessionManager?.dispose() },
  );

  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration(async (event) => {
      if (!sessionManager || !chatPanel) {
        return;
      }
      if (
        event.affectsConfiguration(`${CONFIG_SECTION}.activeAgent`) ||
        event.affectsConfiguration('acp.activeAgent')
      ) {
        try {
          await sessionManager.syncActiveAgentFromSettings();
          await sessionManager.ensureAgentReady();
          await chatPanel.onAgentSwitched();
          sessionTree?.invalidateList();
        } catch (error) {
          logError('Failed to sync active agent from settings', error);
        }
      }
      if (
        event.affectsConfiguration(`${CONFIG_SECTION}.agents`) ||
        event.affectsConfiguration('acp.agents')
      ) {
        chatPanel.notifyConnected();
      }
    }),
  );

  log(`${EXTENSION_DISPLAY_NAME} extension activated`);
}

export function deactivate(): void {
  sessionManager?.dispose();
  sessionManager = undefined;
  chatPanel = undefined;
  sessionTree = undefined;
}

async function connect(): Promise<void> {
  if (!sessionManager || !chatPanel) {
    return;
  }

  const agentName = getActiveAgentDisplayName();
  try {
    chatPanel.showSystemBanner('info', 'Connecting agent', `Starting ${agentName} for this workspace.`);
    await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: `Connecting to ${agentName}...`,
        cancellable: true,
      },
      async (_progress, token) => {
        const connectTask = sessionManager!.connect();
        if (token.isCancellationRequested) {
          return;
        }
        token.onCancellationRequested(() => {
          void sessionManager!.disconnect();
        });
        await connectTask;
      },
    );
    chatPanel.notifyConnected();
    sessionTree?.invalidateList();
    await chatPanel.refreshSessionList({ reset: true });
  } catch (error) {
    logError('Connect failed', error);
    chatPanel.showSystemBanner(
      'warning',
      'Connection failed',
      error instanceof Error ? error.message : String(error),
    );
    vscode.window.showErrorMessage(
      `Failed to connect to ${agentName}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

function disconnect(): void {
  void sessionManager?.disconnect().then(() => {
    chatPanel?.notifyDisconnected();
    sessionTree?.invalidateList();
  });
}

async function newSession(): Promise<void> {
  if (!sessionManager || !chatPanel) {
    return;
  }

  try {
    chatPanel.showSystemBanner('info', 'Starting new session', 'Preparing a clean chat for the current agent.');
    if (!sessionManager.isConnected()) {
      await connect();
    }
    await sessionManager.newSession();
    chatPanel.notifyNewSession();
    sessionTree?.invalidateList();
  } catch (error) {
    logError('New session failed', error);
    vscode.window.showErrorMessage(
      `Failed to start new session: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

async function openSession(sessionId: string): Promise<void> {
  if (!sessionManager || !chatPanel || !sessionId) {
    return;
  }

  const agentName = getActiveAgentDisplayName();
  try {
    chatPanel.showSystemBanner('info', 'Opening session', `Loading ${sessionId.slice(0, 8)} on ${agentName}.`);
    chatPanel.beginReplay();
    await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: `Opening ${agentName} session...`,
        cancellable: false,
      },
      async () => {
        if (!sessionManager!.isConnected()) {
          await sessionManager!.ensureAgentReady();
        }
        await sessionManager!.openSession(sessionId);
      },
    );
    chatPanel.notifySessionOpened();
    sessionTree?.invalidateList();
    await vscode.commands.executeCommand(`${Views.chat}.focus`);
  } catch (error) {
    logError('Open session failed', error);
    vscode.window.showErrorMessage(
      `Failed to open session: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

async function pickSession(): Promise<void> {
  chatPanel?.openSessionPopover();
}

async function logout(): Promise<void> {
  try {
    await sessionManager?.logout();
    chatPanel?.notifyDisconnected();
    sessionTree?.invalidateList();
  } catch (error) {
    logError('Logout failed', error);
    vscode.window.showErrorMessage(
      `Logout failed: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

async function deleteSession(target?: string | SessionTreeItem): Promise<void> {
  if (!sessionManager || !chatPanel) {
    return;
  }

  const id =
    typeof target === 'string'
      ? target
      : target?.sessionId ?? sessionManager.getSession()?.sessionId;
  if (!id) {
    return;
  }

  const confirm = await vscode.window.showWarningMessage(
    `Delete session ${id.slice(0, 8)}…?`,
    { modal: true },
    'Delete',
  );
  if (confirm !== 'Delete') {
    return;
  }

  try {
    await sessionManager.deleteSession(id);
    sessionTree?.invalidateList();
    await chatPanel.refreshSessionList({ reset: true });
    if (!sessionManager.getSession()) {
      chatPanel.notifyNewSession();
    }
  } catch (error) {
    logError('Delete session failed', error);
    vscode.window.showErrorMessage(
      `Failed to delete session: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

async function copySessionId(target?: string | SessionTreeItem): Promise<void> {
  const id =
    typeof target === 'string'
      ? target
      : target?.sessionId ?? sessionManager?.getSession()?.sessionId;
  if (!id) {
    return;
  }
  await vscode.env.clipboard.writeText(id);
  vscode.window.showInformationMessage('Session ID copied');
}

async function forkSession(): Promise<void> {
  if (!sessionManager || !chatPanel) {
    return;
  }

  try {
    if (!sessionManager.getSession()) {
      vscode.window.showWarningMessage('No active session to fork');
      return;
    }
    await sessionManager.forkSession();
    chatPanel.notifyNewSession();
    sessionTree?.invalidateList();
    vscode.window.showInformationMessage('Session forked — you are now in the branched copy.');
  } catch (error) {
    logError('Fork session failed', error);
    vscode.window.showErrorMessage(
      `Failed to fork session: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

async function switchAgentById(agentId: string): Promise<void> {
  if (!sessionManager || !chatPanel || !agentId) {
    return;
  }
  const activeSessionManager = sessionManager;
  const activeChatPanel = chatPanel;

  const registry = getAgentRegistry();
  const agent = registry.agents.find((a) => a.id === agentId);
  if (!agent) {
    return;
  }

  try {
    await activeSessionManager.switchAgent(agentId);
    activeChatPanel.showSystemBanner('info', 'Switching agent', `Connecting ${agent.displayName}.`);
    await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: `Switching to ${agent.displayName}...`,
        cancellable: false,
      },
      async () => {
        await activeSessionManager.ensureAgentReady();
        await activeChatPanel.onAgentSwitched();
      },
    );
    sessionTree?.invalidateList();
    vscode.window.showInformationMessage(`Switched to agent: ${agent.displayName}`);
  } catch (error) {
    logError('Switch agent failed', error);
    vscode.window.showErrorMessage(
      `Failed to switch agent: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

async function switchAgent(): Promise<void> {
  if (!sessionManager) {
    return;
  }

  const registry = getAgentRegistry();
  const picked = await vscode.window.showQuickPick(
    registry.agents.map((agent) => ({
      label: agent.displayName,
      description: agent.id,
      id: agent.id,
    })),
    { title: 'Switch ACP Agent', placeHolder: 'Select agent' },
  );

  if (!picked) {
    return;
  }

  await switchAgentById(picked.id);
}

async function cancel(): Promise<void> {
  try {
    await sessionManager?.cancelTurn();
  } catch (error) {
    logError('Cancel failed', error);
    vscode.window.showErrorMessage(
      `Failed to cancel turn: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}
