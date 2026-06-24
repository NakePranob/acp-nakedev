import { EventEmitter } from 'node:events';
import {
  RequestError,
  type AvailableCommand,
  type ClientSideConnection,
  type NewSessionResponse,
  type SessionConfigOption,
  type SessionInfo as ListedSessionInfo,
  type SessionNotification,
} from '@agentclientprotocol/sdk';
import * as vscode from 'vscode';
import {
  flattenConfigSelect,
  friendlyEditModeName,
  resolveUiFeatures,
} from './agentCapabilities';
import { AgentUiStateStore } from './agentUiState';
import { getAgentRegistry, setActiveAgentId } from './agent/registry';
import type { AgentConfig } from './agentManager';
import { loadForwardedMcpServers } from './mcpConfig';
import { resolveAttachCapabilities } from './attachments';
import type { PendingAttachment } from './attachments';
import { SessionHistoryStore } from './sessionHistory';
import { SessionUpdateHandler } from '../handlers/sessionUpdate';
import { AgentConnectionRegistry } from './agentConnectionRegistry';
import { AgentResourceService } from './session/agentResources';
import { buildPromptContent } from './session/promptService';
import { buildSessionPickerState } from './session/sessionPicker';
import type {
  ActiveSessionInfo,
  AgentListItem,
  SessionCapabilities,
  SessionPickerState,
  UiConfigState,
} from './session/types';
import { CONNECT_TIMEOUT_MS, ContextKeys, SESSION_TIMEOUT_MS } from '../constants';
import { log, logError } from '../utils/logger';
import { ensureHermesConfigured } from '../utils/hermesPath';
import { parseModelCommandOutput } from '../utils/modelsLoader';
import { resolveSessionCwd, sessionDirectoryParams } from './workspaceRoots';
import { withTimeout } from '../utils/timeout';
import type { PermissionRequestView } from '../handlers/permission';

export type {
  ActiveSessionInfo,
  AgentListItem,
  SessionCapabilities,
  SessionPickerEntry,
  SessionPickerState,
  UiConfigState,
} from './session/types';

/** @deprecated Use AcpSessionManager */
export { AcpSessionManager as HermesSessionManager };

export class AcpSessionManager extends EventEmitter {
  private agentRegistry: AgentConnectionRegistry;
  private sessionsByAgent = new Map<string, ActiveSessionInfo>();
  private session: ActiveSessionInfo | null = null;
  private turnInProgress = false;
  private cancelRequested = false;
  private pendingCommands = new Map<string, AvailableCommand[]>();
  private agentUi = new AgentUiStateStore();
  private resources: AgentResourceService;
  private agentCrashed = false;
  private agentReadyPromise: Promise<void> | null = null;
  private connectPromise: Promise<ActiveSessionInfo> | null = null;
  private pickerCursor: string | null = null;
  private pickerSessions: ListedSessionInfo[] = [];
  private permissionListeners = new Set<(request: PermissionRequestView | null) => void>();

  constructor(
    private readonly sessionUpdateHandler: SessionUpdateHandler,
    private readonly historyStore: SessionHistoryStore,
  ) {
    super();
    this.agentRegistry = new AgentConnectionRegistry(sessionUpdateHandler);
    this.resources = new AgentResourceService(
      this.agentUi,
      () => this.agentRegistry.getActiveAgent(),
      () => this.notifyChange(),
    );
  }

  isAgentCrashed(): boolean {
    return this.agentCrashed;
  }

  private stashSessionForActiveAgent(): void {
    const agentId = this.agentRegistry.getActiveAgentId();
    if (this.session) {
      this.sessionsByAgent.set(agentId, this.session);
    } else {
      this.sessionsByAgent.delete(agentId);
    }
  }

  private restoreSessionForAgent(agentId: string): void {
    const stashed = this.sessionsByAgent.get(agentId) ?? null;
    if (stashed && stashed.agentId && stashed.agentId !== agentId) {
      this.sessionsByAgent.delete(agentId);
      this.session = null;
      return;
    }
    this.session = stashed ? { ...stashed, agentId: stashed.agentId ?? agentId } : null;
  }

  private wireProcessExitHandler(): void {
    const runtime = this.agentRegistry.getActiveRuntime();
    const agentId = this.agentRegistry.getActiveAgentId();
    runtime.agentManager.onProcessExit = () => {
      if (this.agentRegistry.getActiveAgentId() !== agentId) {
        return;
      }
      if (this.agentRegistry.getActiveRuntime() !== runtime) {
        return;
      }
      this.agentCrashed = true;
      this.connectionManager.clear();
      void vscode.commands.executeCommand('setContext', ContextKeys.connected, false);
      this.notifyChange();
      void vscode.window
        .showWarningMessage(
          'Agent process exited unexpectedly. Send a message to reconnect.',
          'Reconnect',
        )
        .then((choice) => {
          if (choice === 'Reconnect') {
            void this.connect().catch((error) => logError('Auto-reconnect failed', error));
          }
        });
    };
  }

  onDidChange(listener: () => void): void {
    this.on('change', listener);
  }

  private notifyChange(): void {
    this.emit('change');
  }

  private get connectionManager() {
    return this.agentRegistry.getActiveRuntime().connectionManager;
  }

  isConnected(): boolean {
    return this.connectionManager.getConnection() !== null;
  }

  isTurnInProgress(): boolean {
    return this.turnInProgress;
  }

  isCancelling(): boolean {
    return this.cancelRequested && this.turnInProgress;
  }

  getSession(): ActiveSessionInfo | null {
    return this.session;
  }

  listLocalSessions(cwd?: string) {
    return this.historyStore.list(cwd, this.agentRegistry.getActiveAgentId());
  }

  getConnection(): ClientSideConnection | null {
    return this.connectionManager.getConnection()?.connection ?? null;
  }

  getCapabilities(): SessionCapabilities {
    const caps = this.connectionManager.getConnection()?.initResponse.agentCapabilities;
    return {
      list: Boolean(caps?.sessionCapabilities?.list),
      load: Boolean(caps?.loadSession),
      resume: Boolean(caps?.sessionCapabilities?.resume),
      delete: Boolean(caps?.sessionCapabilities?.delete),
      close: Boolean(caps?.sessionCapabilities?.close),
      fork: Boolean(caps?.sessionCapabilities?.fork),
    };
  }

  getUiConfig(): UiConfigState {
    const session = this.session;
    const agent = this.agentRegistry.getActiveAgent();
    const cache = this.agentUi.get(agent.id);
    const agentCaps = this.connectionManager.getConnection()?.initResponse.agentCapabilities;
    const features = resolveUiFeatures(
      agent,
      session,
      agentCaps,
      this.isConnected(),
      cache.skills.length,
    );

    const modes = flattenConfigSelect(session?.configOptions, 'mode');
    const models = flattenConfigSelect(session?.configOptions, 'model');

    if (!modes.length && session?.modes) {
      for (const mode of session.modes.availableModes) {
        modes.push({
          id: mode.id,
          name: friendlyEditModeName(mode.id, mode.name),
          current: mode.id === session.modes.currentModeId,
        });
      }
    }

    if (features.modelViaCommand && !models.length) {
      const currentId = cache.sessionModelId ?? cache.modelCatalog.defaultModel ?? null;
      for (const entry of cache.modelCatalog.models) {
        models.push({
          id: entry.id,
          name: entry.name,
          current: entry.id === currentId,
        });
      }
    }

    const providers: UiConfigState['providers'] = [];
    if (features.showProvider) {
      for (const p of cache.providers) {
        providers.push({
          id: p.id,
          name: p.id,
          current: p.id === (cache.selectedProvider ?? cache.modelCatalog.provider),
        });
      }
    }

    const currentModel = models.find((m) => m.current);
    const currentProvider = providers.find((p) => p.current);
    let modelSummary = currentModel?.name ?? 'Model';
    if (features.showProvider && currentProvider) {
      modelSummary = `${currentProvider.name} · ${modelSummary}`;
    }

    if (features.showProvider && !cache.providers.length) {
      void this.resources.ensureProvidersLoaded().then(() => this.notifyChange());
    }

    const registry = getAgentRegistry();
    const activeId = this.agentRegistry.getActiveAgentId();
    const agents: AgentListItem[] = registry.agents.map((entry) => ({
      id: entry.id,
      name: entry.displayName,
      current: entry.id === activeId,
    }));

    return {
      agentId: agent.id,
      agentName: agent.displayName,
      agents,
      modes,
      models,
      providers,
      commands: session?.availableCommands ?? [],
      skills: cache.skills,
      mcpServers: this.resources.getMcpDisplay(),
      features,
      modelSummary,
      sessionCapabilities: this.getCapabilities(),
    };
  }

  listAgents(): AgentListItem[] {
    const registry = getAgentRegistry();
    const activeId = this.agentRegistry.getActiveAgentId();
    return registry.agents.map((entry) => ({
      id: entry.id,
      name: entry.displayName,
      current: entry.id === activeId,
    }));
  }

  applyAvailableCommands(sessionId: string, commands: AvailableCommand[]): void {
    if (this.session?.sessionId === sessionId) {
      this.session.availableCommands = commands;
      this.pendingCommands.delete(sessionId);
      this.notifyChange();
      return;
    }
    this.pendingCommands.set(sessionId, commands);
    log(`Buffered ${commands.length} commands for session ${sessionId.slice(0, 8)}`);
  }

  private takePendingCommands(sessionId: string): AvailableCommand[] {
    const pending = this.pendingCommands.get(sessionId);
    if (pending) {
      this.pendingCommands.delete(sessionId);
    }
    return pending ?? [];
  }

  async refreshSkills(): Promise<void> {
    await this.resources.refreshSkills();
  }

  async refreshModels(): Promise<void> {
    await this.resources.refreshModels();
  }

  async setProvider(providerId: string): Promise<void> {
    await this.resources.setProvider(providerId);
  }

  async refreshMcpDisplay(): Promise<void> {
    await this.resources.refreshMcpDisplay();
  }

  addPermissionListener(listener: (request: PermissionRequestView | null) => void): void {
    this.permissionListeners.add(listener);
    this.connectionManager.getPermissionHandler().addListener(listener);
  }

  removePermissionListener(listener: (request: PermissionRequestView | null) => void): void {
    this.permissionListeners.delete(listener);
    this.connectionManager.getPermissionHandler().removeListener(listener);
  }

  getPendingPermissionRequests(sessionId?: string | null): PermissionRequestView[] {
    if (!sessionId) {
      return [];
    }
    return this.connectionManager.getPermissionHandler().getPendingRequestsForSession(sessionId);
  }

  resolvePermissionRequest(requestId: number, optionId?: string): boolean {
    return this.connectionManager.getPermissionHandler().resolveRequest(requestId, optionId);
  }

  async openPermissionDiff(requestId: number): Promise<boolean> {
    return this.connectionManager.getPermissionHandler().openDiffPreview(requestId);
  }

  private async refreshAgentResources(): Promise<void> {
    void this.resources.refreshAll();
  }

  async logout(): Promise<void> {
    if (!this.isConnected()) {
      return;
    }
    const conn = this.requireConnection();
    if (conn.logout) {
      await conn.logout({});
    }
    await this.disconnect();
  }

  applyConfigOptions(options: SessionConfigOption[] | null): void {
    if (!this.session) {
      return;
    }
    this.session.configOptions = options;
    this.notifyChange();
  }

  applyMode(modeId: string): void {
    if (!this.session?.modes) {
      return;
    }
    this.session.modes.currentModeId = modeId;
    this.notifyChange();
  }

  applySessionTitle(title: string): void {
    if (!this.session) {
      return;
    }
    this.session.title = title;
    this.historyStore.setTitle(this.session.sessionId, title);
    this.notifyChange();
  }

  getAgentConfig(): AgentConfig {
    const agent = this.agentRegistry.getActiveAgent();
    return {
      command: agent.command,
      args: agent.args,
      cwd: this.sessionCwd(),
      hermesCompat: Boolean(agent.hermesCompat),
      env: agent.env,
    };
  }

  private sessionCwd(): string {
    return resolveSessionCwd(this.agentRegistry.getActiveAgent());
  }

  resetSessionPicker(): void {
    this.pickerCursor = null;
    this.pickerSessions = [];
  }

  async getSessionPickerState(options?: {
    reset?: boolean;
    loadMore?: boolean;
  }): Promise<SessionPickerState> {
    return buildSessionPickerState(
      {
        connected: this.isConnected(),
        activeSessionId: this.session?.sessionId,
        hasActiveSession: Boolean(this.session),
        sessionCwd: this.sessionCwd(),
        caps: this.getCapabilities(),
        listSessions: (opts) => this.listSessions(opts),
        listLocalSessions: (cwd) => this.listLocalSessions(cwd),
        getPickerCursor: () => this.pickerCursor,
        setPickerCursor: (cursor) => {
          this.pickerCursor = cursor;
        },
        getPickerSessions: () => this.pickerSessions,
        setPickerSessions: (sessions) => {
          this.pickerSessions = sessions;
        },
        resetPicker: () => this.resetSessionPicker(),
      },
      options,
    );
  }

  async syncActiveAgentFromSettings(): Promise<void> {
    const registry = getAgentRegistry();
    if (registry.activeAgentId === this.agentRegistry.getActiveAgentId()) {
      return;
    }
    await this.switchAgent(registry.activeAgentId);
  }

  async switchAgent(agentId: string): Promise<void> {
    if (agentId === this.agentRegistry.getActiveAgentId()) {
      return;
    }
    this.stashSessionForActiveAgent();
    await this.closeCurrentSession();
    const oldRuntime = this.agentRegistry.getActiveRuntime();
    oldRuntime.agentManager.onProcessExit = null;
    oldRuntime.dispose();
    this.agentRegistry.setActiveAgentId(agentId);
    await setActiveAgentId(agentId);
    for (const listener of this.permissionListeners) {
      this.connectionManager.getPermissionHandler().addListener(listener);
    }
    this.restoreSessionForAgent(agentId);
    this.agentCrashed = false;
    void this.refreshAgentResources();
    this.notifyChange();
  }

  async resumeStashedSession(): Promise<ActiveSessionInfo | null> {
    const sessionId = this.session?.sessionId;
    if (!sessionId) {
      return null;
    }

    await withTimeout(this.ensureAgentReady(), CONNECT_TIMEOUT_MS, 'Agent connection');
    void this.refreshAgentResources();

    const loaded = await withTimeout(
      this.hydrateSession(sessionId),
      SESSION_TIMEOUT_MS,
      'Session load',
    );
    this.sessionsByAgent.set(loaded.agentId, loaded);
    this.historyStore.upsert({
      sessionId,
      cwd: loaded.cwd,
      agentId: loaded.agentId,
      title: loaded.title,
    });
    this.historyStore.touch(sessionId);
    await this.refreshModels();
    this.notifyChange();
    return loaded;
  }

  async ensureAgentReady(): Promise<void> {
    if (this.isConnected()) {
      return;
    }

    if (!this.agentReadyPromise) {
      this.agentReadyPromise = this.runEnsureAgentReady().finally(() => {
        this.agentReadyPromise = null;
      });
    }

    await this.agentReadyPromise;
  }

  private async runEnsureAgentReady(): Promise<void> {
    if (this.isConnected()) {
      return;
    }

    const agent = this.agentRegistry.getActiveAgent();
    const agentConfig = this.getAgentConfig();
    if (agent.hermesCompat) {
      agentConfig.command = await ensureHermesConfigured();
    } else if (!agentConfig.command.trim()) {
      throw new Error(`Agent "${agent.id}" has no command configured in acpNakedev.agents`);
    }

    log(`Starting agent ${agent.displayName} (${agent.id})`);
    const runtime = this.agentRegistry.getActiveRuntime();
    const child = runtime.agentManager.spawn(agentConfig);
    await runtime.connectionManager.connect(child);
    this.agentCrashed = false;
    this.wireProcessExitHandler();
  }

  async connect(): Promise<ActiveSessionInfo> {
    if (this.isConnected() && this.session) {
      return this.session;
    }

    if (this.connectPromise) {
      return this.connectPromise;
    }

    this.connectPromise = this.runConnect().finally(() => {
      this.connectPromise = null;
    });
    return this.connectPromise;
  }

  private async runConnect(): Promise<ActiveSessionInfo> {
    this.agentCrashed = false;
    const agentId = this.agentRegistry.getActiveAgentId();

    await withTimeout(this.ensureAgentReady(), CONNECT_TIMEOUT_MS, 'Agent connection');

    const stashed = this.sessionsByAgent.get(agentId) ?? null;
    if (!this.session || this.session.agentId !== agentId) {
      this.session = stashed;
    }

    if (this.session?.sessionId) {
      try {
        log(`connect: hydrating session ${this.session.sessionId.slice(0, 8)} for ${agentId}`);
        const loaded = await withTimeout(
          this.hydrateSession(this.session.sessionId),
          SESSION_TIMEOUT_MS,
          'Session load',
        );
        this.sessionsByAgent.set(agentId, loaded);
        void this.refreshAgentResources();
        await this.refreshModels();
        this.notifyChange();
        return loaded;
      } catch (error) {
        logError('connect: session hydrate failed, creating new session', error);
        this.sessionsByAgent.delete(agentId);
        this.session = null;
      }
    }

    void this.refreshAgentResources();
    this.session = await withTimeout(
      this.createSession(this.requireConnection(), this.sessionCwd()),
      SESSION_TIMEOUT_MS,
      'New session',
    );
    this.sessionsByAgent.set(agentId, this.session);
    await this.refreshModels();
    this.notifyChange();
    return this.session;
  }

  async newSession(): Promise<ActiveSessionInfo> {
    await this.closeCurrentSession();
    await this.ensureAgentReady();
    void this.refreshAgentResources();
    this.session = await this.createSession(this.requireConnection(), this.sessionCwd());
    await this.refreshModels();
    this.notifyChange();
    return this.session;
  }

  async forkSession(): Promise<ActiveSessionInfo> {
    const caps = this.getCapabilities();
    if (!caps.fork || !this.session) {
      throw new Error('Session fork is not supported');
    }

    await this.ensureAgentReady();
    const cwd = this.sessionCwd();
    const params = await this.buildSessionRequest(cwd);
    const connection = this.requireConnection();

    const response = await connection.unstable_forkSession({
      sessionId: this.session.sessionId,
      cwd: params.cwd,
      additionalDirectories: params.additionalDirectories,
      mcpServers: params.mcpServers,
    });

    this.session = this.sessionFromResponse(response, cwd);
    this.persistSession(this.session);
    await this.refreshModels();
    this.notifyChange();
    return this.session;
  }

  async listSessions(options?: {
    cwd?: string;
    cursor?: string | null;
  }): Promise<{ sessions: ListedSessionInfo[]; nextCursor?: string | null }> {
    if (!this.isConnected()) {
      throw new Error('Agent is not connected');
    }
    const response = await this.requireConnection().listSessions({
      cwd: options?.cwd ?? null,
      cursor: options?.cursor ?? null,
    });
    return {
      sessions: response.sessions,
      nextCursor: response.nextCursor,
    };
  }

  async openSession(sessionId: string): Promise<ActiveSessionInfo> {
    if (this.session?.sessionId === sessionId) {
      return this.session;
    }

    if (this.session) {
      this.stashSessionForActiveAgent();
      this.session = null;
    }

    await withTimeout(this.ensureAgentReady(), CONNECT_TIMEOUT_MS, 'Agent connection');
    void this.refreshAgentResources();

    this.session = {
      sessionId,
      agentId: this.agentRegistry.getActiveAgentId(),
      cwd: this.sessionCwd(),
      modes: null,
      configOptions: null,
      availableCommands: this.takePendingCommands(sessionId),
    };
    await vscode.commands.executeCommand('setContext', ContextKeys.connected, true);
    this.notifyChange();

    const loaded = await withTimeout(
      this.hydrateSession(sessionId),
      SESSION_TIMEOUT_MS,
      'Session load',
    );
    this.sessionsByAgent.set(loaded.agentId, loaded);
    this.historyStore.upsert({
      sessionId,
      cwd: loaded.cwd,
      agentId: loaded.agentId,
      title: loaded.title,
    });
    this.historyStore.touch(sessionId);
    await this.refreshModels();
    this.notifyChange();
    return loaded;
  }

  private async hydrateSession(sessionId: string): Promise<ActiveSessionInfo> {
    const connection = this.requireConnection();
    const agentId = this.agentRegistry.getActiveAgentId();
    const cwd = this.sessionCwd();
    const params = await this.buildSessionRequest(cwd);
    const caps = this.getCapabilities();

    if (!caps.load && !caps.resume) {
      throw new Error('Agent does not support loading or resuming sessions');
    }

    const response = caps.load
      ? await connection.loadSession({
          sessionId,
          cwd: params.cwd,
          additionalDirectories: params.additionalDirectories,
          mcpServers: params.mcpServers,
        })
      : await connection.resumeSession({
          sessionId,
          cwd: params.cwd,
          additionalDirectories: params.additionalDirectories,
          mcpServers: params.mcpServers,
        });

    const session: ActiveSessionInfo = {
      sessionId,
      agentId,
      cwd,
      title: this.session?.title,
      modes: response.modes ?? null,
      configOptions: response.configOptions ?? null,
      availableCommands:
        this.session?.availableCommands.length
          ? this.session.availableCommands
          : this.takePendingCommands(sessionId),
    };

    this.session = session;
    await vscode.commands.executeCommand('setContext', ContextKeys.connected, true);
    return session;
  }

  async deleteSession(sessionId: string): Promise<void> {
    const caps = this.getCapabilities();

    if (this.isConnected() && caps.delete) {
      await this.ensureAgentReady();
      await this.requireConnection().deleteSession({ sessionId });
    }

    await this.historyStore.remove(sessionId);
    this.pickerSessions = this.pickerSessions.filter((session) => session.sessionId !== sessionId);

    if (this.session?.sessionId === sessionId) {
      this.session = null;
    }
    this.notifyChange();
  }

  async clearLocalSessionHistory(): Promise<void> {
    const agentId = this.agentRegistry.getActiveAgentId();
    await this.historyStore.clearForAgent(agentId, this.sessionCwd());
    this.resetSessionPicker();
    this.notifyChange();
  }

  private getAttachCapabilities() {
    const agent = this.agentRegistry.getActiveAgent();
    const promptCaps =
      this.connectionManager.getConnection()?.initResponse.agentCapabilities?.promptCapabilities;
    return resolveAttachCapabilities(agent, promptCaps, this.isConnected());
  }

  async sendPrompt(text: string, attachments: PendingAttachment[] = []): Promise<void> {
    const connInfo = this.connectionManager.getConnection();
    if (!connInfo || !this.session) {
      throw new Error('Not connected to agent');
    }

    this.setTurnInProgress(true);

    try {
      const trimmed = text.trim();
      const prompt = await buildPromptContent(
        trimmed,
        attachments,
        this.session.cwd,
        this.getAttachCapabilities(),
      );

      log(
        `sendPrompt: ${trimmed.slice(0, 80) || attachments.map((a) => a.label).join(', ')} (+${prompt.length - 1} context blocks)`,
      );
      const response = await connInfo.connection.prompt({
        sessionId: this.session.sessionId,
        prompt,
      });
      if (response.stopReason === 'cancelled') {
        log('Prompt turn cancelled');
      }
      this.historyStore.upsert({
        sessionId: this.session.sessionId,
        cwd: this.session.cwd,
        agentId: this.session.agentId ?? this.agentRegistry.getActiveAgentId(),
        title: this.session.title,
        firstPrompt: trimmed || attachments.map((a) => a.label).join(', '),
      });
      this.historyStore.touch(this.session.sessionId);
      this.notifyChange();
    } finally {
      this.setTurnInProgress(false);
    }
  }

  private async promptInternal(text: string): Promise<string> {
    if (!this.session) {
      throw new Error('No active session');
    }

    const sessionId = this.session.sessionId;
    const chunks: string[] = [];
    const listener = (notification: SessionNotification): void => {
      if (notification.sessionId !== sessionId) {
        return;
      }
      const update = notification.update as {
        sessionUpdate?: string;
        content?: { type?: string; text?: string };
      };
      if (update.sessionUpdate === 'agent_message_chunk' && update.content?.type === 'text') {
        if (update.content.text) {
          chunks.push(update.content.text);
        }
      }
    };

    this.sessionUpdateHandler.addListener(listener);
    try {
      await this.requireConnection().prompt({
        sessionId,
        prompt: [{ type: 'text', text }],
      });
      return chunks.join('');
    } finally {
      this.sessionUpdateHandler.removeListener(listener);
    }
  }

  private setTurnInProgress(active: boolean): void {
    this.turnInProgress = active;
    if (!active) {
      this.cancelRequested = false;
    }
    void vscode.commands.executeCommand('setContext', ContextKeys.turnInProgress, active);
    this.notifyChange();
  }

  async setMode(modeId: string): Promise<void> {
    if (!this.session) {
      return;
    }

    const modeOpt = this.session.configOptions?.find((o) => o.category === 'mode');
    if (modeOpt) {
      await this.setConfigOption(modeOpt.id, modeId);
      return;
    }

    await this.requireConnection().setSessionMode({
      sessionId: this.session.sessionId,
      modeId,
    });
    this.applyMode(modeId);
  }

  async setModel(modelId: string): Promise<void> {
    if (!this.session || !modelId) {
      return;
    }

    const modelOpt = this.session.configOptions?.find((o) => o.category === 'model');
    if (modelOpt) {
      await this.setConfigOption(modelOpt.id, modelId);
      return;
    }

    const agent = this.agentRegistry.getActiveAgent();
    if (agent.hermesCompat) {
      const responseText = await this.promptInternal(`/model ${modelId}`);
      const parsed = parseModelCommandOutput(responseText);
      const cache = this.agentUi.get(agent.id);
      cache.sessionModelId = parsed.model ?? modelId;
      this.notifyChange();
      return;
    }

    log(`setModel: no model API for agent ${agent.id}`);
  }

  async setConfigOption(configId: string, value: string): Promise<void> {
    if (!this.session) {
      return;
    }

    const response = await this.requireConnection().setSessionConfigOption({
      sessionId: this.session.sessionId,
      configId,
      value,
    });
    this.applyConfigOptions(response.configOptions);
  }

  async cancelTurn(): Promise<void> {
    if (!this.session || !this.turnInProgress) {
      log('cancelTurn: no active turn to cancel');
      return;
    }

    const sessionId = this.session.sessionId;
    this.cancelRequested = true;
    this.notifyChange();

    this.connectionManager.cancelSessionWork(sessionId);
    log(`cancelTurn: session/cancel for ${sessionId.slice(0, 8)}`);
    await this.requireConnection().cancel({ sessionId });
  }

  private async closeCurrentSession(): Promise<void> {
    if (!this.session) {
      return;
    }

    const sessionId = this.session.sessionId;
    const caps = this.getCapabilities();

    if (caps.close && this.isConnected()) {
      try {
        await this.requireConnection().closeSession({ sessionId });
        log(`closeSession: ${sessionId.slice(0, 8)}`);
      } catch (error) {
        logError('closeSession failed', error);
      }
    }

    this.session = null;
  }

  async disconnect(): Promise<void> {
    await this.closeCurrentSession();
    const runtime = this.agentRegistry.getActiveRuntime();
    runtime.agentManager.onProcessExit = null;
    runtime.agentManager.kill();
    runtime.connectionManager.dispose();
    this.cancelRequested = false;
    this.setTurnInProgress(false);
    void vscode.commands.executeCommand('setContext', ContextKeys.connected, false);
    this.notifyChange();
  }

  dispose(): void {
    void this.disconnect();
    this.agentRegistry.disposeAll();
    this.removeAllListeners();
  }

  private requireConnection(): ClientSideConnection {
    const conn = this.connectionManager.getConnection()?.connection;
    if (!conn) {
      throw new Error('Agent is not connected');
    }
    return conn;
  }

  private persistSession(session: ActiveSessionInfo): void {
    this.historyStore.upsert({
      sessionId: session.sessionId,
      cwd: session.cwd,
      agentId: session.agentId ?? this.agentRegistry.getActiveAgentId(),
      title: session.title,
    });
  }

  private async buildSessionRequest(cwd: string): Promise<{
    cwd: string;
    additionalDirectories: string[];
    mcpServers: Awaited<ReturnType<typeof loadForwardedMcpServers>>;
  }> {
    const dirs = sessionDirectoryParams(cwd);
    const agent = this.agentRegistry.getActiveAgent();
    const mcpServers = await loadForwardedMcpServers(agent);
    return { cwd: dirs.cwd, additionalDirectories: dirs.additionalDirectories, mcpServers };
  }

  private sessionFromResponse(response: NewSessionResponse, cwd: string): ActiveSessionInfo {
    return {
      sessionId: response.sessionId,
      agentId: this.agentRegistry.getActiveAgentId(),
      cwd,
      modes: response.modes ?? null,
      configOptions: response.configOptions ?? null,
      availableCommands: this.takePendingCommands(response.sessionId),
    };
  }

  private async createSession(
    connection: ClientSideConnection,
    cwd: string,
  ): Promise<ActiveSessionInfo> {
    const params = await this.buildSessionRequest(cwd);

    try {
      const response = await connection.newSession(params);
      await vscode.commands.executeCommand('setContext', ContextKeys.connected, true);
      return this.sessionFromResponse(response, cwd);
    } catch (error) {
      if (!this.isAuthRequiredError(error)) {
        throw error;
      }
      await this.runAuthFlow(connection);
      const response = await connection.newSession(params);
      await vscode.commands.executeCommand('setContext', ContextKeys.connected, true);
      return this.sessionFromResponse(response, cwd);
    }
  }

  private isAuthRequiredError(error: unknown): boolean {
    return (
      (error instanceof RequestError && error.code === -32000) ||
      (typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        (error as { code: number }).code === -32000)
    );
  }

  private async runAuthFlow(connection: ClientSideConnection): Promise<void> {
    const connInfo = this.connectionManager.getConnection();
    const authMethods = connInfo?.initResponse.authMethods;
    if (!authMethods?.length) {
      throw new Error('Agent requires authentication but no auth methods were advertised');
    }

    let selected = authMethods[0];
    if (authMethods.length > 1) {
      const picked = await vscode.window.showQuickPick(
        authMethods.map((method) => ({
          label: method.name,
          description: method.description ?? '',
          method,
        })),
        { title: 'Agent Authentication', placeHolder: 'Select auth method' },
      );
      if (!picked) {
        throw new Error('Authentication cancelled');
      }
      selected = picked.method;
    } else {
      const confirm = await vscode.window.showInformationMessage(
        `Authentication required via "${selected.name}".`,
        { modal: true },
        'Authenticate',
      );
      if (confirm !== 'Authenticate') {
        throw new Error('Authentication cancelled');
      }
    }

    log(`Authenticating with ${selected.name}`);
    await connection.authenticate({ methodId: selected.id });
  }
}
