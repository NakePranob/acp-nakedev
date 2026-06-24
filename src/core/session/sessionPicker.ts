import type { SessionInfo as ListedSessionInfo } from '@agentclientprotocol/sdk';
import type { PersistedSessionEntry } from '../sessionHistory';
import type { SessionCapabilities, SessionPickerEntry, SessionPickerState } from './types';

export interface SessionPickerDeps {
  connected: boolean;
  activeSessionId?: string;
  hasActiveSession: boolean;
  sessionCwd: string;
  caps: SessionCapabilities;
  listSessions: (options: {
    cwd?: string;
    cursor?: string | null;
  }) => Promise<{ sessions: ListedSessionInfo[]; nextCursor?: string | null }>;
  listLocalSessions: (cwd: string) => PersistedSessionEntry[];
  getPickerCursor: () => string | null;
  setPickerCursor: (cursor: string | null) => void;
  getPickerSessions: () => ListedSessionInfo[];
  setPickerSessions: (sessions: ListedSessionInfo[]) => void;
  resetPicker: () => void;
}

export async function buildSessionPickerState(
  deps: SessionPickerDeps,
  options?: { reset?: boolean; loadMore?: boolean },
): Promise<SessionPickerState> {
  if (options?.reset) {
    deps.resetPicker();
  }

  const activeId = deps.activeSessionId;
  const caps = deps.connected
    ? deps.caps
    : { list: false, load: false, resume: false, delete: false, close: false, fork: false };
  const entries: SessionPickerEntry[] = [];

  if (deps.connected && caps.list) {
    if (options?.reset) {
      deps.setPickerCursor(null);
      deps.setPickerSessions([]);
    }
    if (options?.reset || options?.loadMore || deps.getPickerSessions().length === 0) {
      const result = await deps.listSessions({
        cwd: deps.sessionCwd,
        cursor: deps.getPickerCursor(),
      });
      const merged =
        options?.loadMore && !options?.reset
          ? [...deps.getPickerSessions(), ...result.sessions]
          : result.sessions;
      deps.setPickerSessions(merged);
      deps.setPickerCursor(result.nextCursor ?? null);
    }

    for (const session of deps.getPickerSessions()) {
      const updated = session.updatedAt ? relativeTime(session.updatedAt) : 'recent';
      entries.push({
        id: session.sessionId,
        label: session.title?.trim() || `${session.sessionId.slice(0, 8)}…`,
        description: `${session.sessionId.slice(0, 8)} • ${updated} • live agent session`,
        source: 'agent',
        isActive: session.sessionId === activeId,
        canDelete: caps.delete,
      });
    }
  } else {
    for (const entry of deps.listLocalSessions(deps.sessionCwd)) {
      const snippet = entry.firstPrompt?.trim()?.slice(0, 28);
      entries.push({
        id: entry.sessionId,
        label:
          entry.title?.trim() ||
          entry.firstPrompt?.trim()?.slice(0, 40) ||
          `${entry.sessionId.slice(0, 8)}…`,
        description: `${entry.sessionId.slice(0, 8)} • ${relativeTime(entry.lastActiveAt) ?? 'offline'}${snippet ? ` • ${snippet}` : ''}`,
        source: 'local',
        isActive: entry.sessionId === activeId,
        canDelete: true,
      });
    }
  }

  return {
    connected: deps.connected,
    sessions: entries,
    canFork: caps.fork && deps.hasActiveSession,
    canDelete: entries.some((entry) => entry.canDelete),
    canLogout: deps.connected,
    hasMore: Boolean(deps.getPickerCursor()),
    canClearLocal: !deps.connected || !caps.list,
  };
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
  if (days < 7) {
    return `${days}d ago`;
  }
  return new Date(timestamp).toLocaleDateString();
}
