import * as vscode from 'vscode';

export interface PersistedSessionEntry {
  sessionId: string;
  cwd: string;
  agentId?: string;
  title?: string;
  firstPrompt?: string;
  createdAt: string;
  lastActiveAt: string;
}

const STORAGE_KEY = 'acp.sessionHistory';
const LEGACY_STORAGE_KEY = 'hermes.sessionHistory';

export class SessionHistoryStore {
  private readonly onDidChangeEmitter = new vscode.EventEmitter<void>();
  readonly onDidChange = this.onDidChangeEmitter.event;

  constructor(private readonly storage: vscode.Memento) {}

  list(cwd?: string, agentId?: string): PersistedSessionEntry[] {
    const all = this.readAll();
    let filtered = cwd ? all.filter((entry) => entry.cwd === cwd) : all;
    if (agentId) {
      filtered = filtered.filter((entry) => {
        if (entry.agentId) {
          return entry.agentId === agentId;
        }
        // Legacy entries (before agentId) — attribute to default Hermes only.
        return agentId === 'hermes';
      });
    }
    return filtered.sort((a, b) => Date.parse(b.lastActiveAt) - Date.parse(a.lastActiveAt));
  }

  upsert(entry: Omit<PersistedSessionEntry, 'createdAt' | 'lastActiveAt'> & Partial<Pick<PersistedSessionEntry, 'createdAt' | 'lastActiveAt'>>): void {
    const all = this.readAll();
    const now = new Date().toISOString();
    const index = all.findIndex((item) => item.sessionId === entry.sessionId);

    if (index >= 0) {
      all[index] = {
        ...all[index],
        ...entry,
        lastActiveAt: now,
      };
    } else {
      all.unshift({
        sessionId: entry.sessionId,
        cwd: entry.cwd,
        agentId: entry.agentId,
        title: entry.title,
        firstPrompt: entry.firstPrompt,
        createdAt: entry.createdAt ?? now,
        lastActiveAt: entry.lastActiveAt ?? now,
      });
    }

    void this.writeAll(all.slice(0, 100));
    this.onDidChangeEmitter.fire();
  }

  touch(sessionId: string): void {
    const all = this.readAll();
    const index = all.findIndex((item) => item.sessionId === sessionId);
    if (index < 0) {
      return;
    }
    all[index].lastActiveAt = new Date().toISOString();
    void this.writeAll(all);
    this.onDidChangeEmitter.fire();
  }

  setTitle(sessionId: string, title: string): void {
    const all = this.readAll();
    const index = all.findIndex((item) => item.sessionId === sessionId);
    if (index < 0) {
      return;
    }
    all[index].title = title;
    void this.writeAll(all);
    this.onDidChangeEmitter.fire();
  }

  async remove(sessionId: string): Promise<void> {
    const all = this.readAll().filter((item) => item.sessionId !== sessionId);
    await this.writeAll(all);
    this.onDidChangeEmitter.fire();
  }

  async clearForAgent(agentId: string, cwd?: string): Promise<void> {
    const all = this.readAll().filter((entry) => {
      const cwdMatch = !cwd || entry.cwd === cwd;
      if (!cwdMatch) {
        return true;
      }
      const entryAgent = entry.agentId ?? 'hermes';
      return entryAgent !== agentId;
    });
    await this.writeAll(all);
    this.onDidChangeEmitter.fire();
  }

  private readAll(): PersistedSessionEntry[] {
    const current = this.storage.get<PersistedSessionEntry[]>(STORAGE_KEY, []);
    if (current.length) {
      return current;
    }
    const legacy = this.storage.get<PersistedSessionEntry[]>(LEGACY_STORAGE_KEY, []);
    if (legacy.length) {
      void this.storage.update(STORAGE_KEY, legacy);
    }
    return legacy;
  }

  private async writeAll(entries: PersistedSessionEntry[]): Promise<void> {
    await this.storage.update(STORAGE_KEY, entries);
  }

  dispose(): void {
    this.onDidChangeEmitter.dispose();
  }
}
