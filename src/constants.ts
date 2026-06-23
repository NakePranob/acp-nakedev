/** Extension branding and VS Code contribution IDs. */
export const EXTENSION_DISPLAY_NAME = 'ACP Nakedev';
export const EXTENSION_NAME = 'acp-nakedev';
export const CLIENT_NAME = 'acp-nakedev';

export const Views = {
  container: 'acp-nakedev',
  chat: 'acp-nakedev.chat',
  sessions: 'acp-nakedev.sessions',
} as const;

export const Commands = {
  connect: 'acp.connect',
  disconnect: 'acp.disconnect',
  newSession: 'acp.newSession',
  cancel: 'acp.cancel',
  showLog: 'acp.showLog',
  openSettings: 'acp.openSettings',
  refreshSessions: 'acp.refreshSessions',
  loadMoreSessions: 'acp.loadMoreSessions',
  openSession: 'acp.openSession',
  deleteSession: 'acp.deleteSession',
  copySessionId: 'acp.copySessionId',
  pickSession: 'acp.pickSession',
  forkSession: 'acp.forkSession',
  switchAgent: 'acp.switchAgent',
  switchAgentById: 'acp.switchAgentById',
  manageAgents: 'acp.manageAgents',
  logout: 'acp.logout',
} as const;

export const ContextKeys = {
  connected: 'acp.connected',
  turnInProgress: 'acp.turnInProgress',
  canDeleteSession: 'acp.canDeleteSession',
} as const;

export const CONNECT_TIMEOUT_MS = 60_000;
export const SESSION_TIMEOUT_MS = 120_000;
