import type { HermesModelCatalog } from '../utils/modelsLoader';
import type { SkillEntry } from '../utils/skillsLoader';

export interface AgentUiCache {
  skills: SkillEntry[];
  skillsLoadedAt: number;
  modelCatalog: HermesModelCatalog;
  sessionModelId: string | null;
  selectedProvider: string | null;
  providers: Array<{ id: string; modelCount: number }>;
  providersLoadedAt: number;
  modelsLoadedAt: number;
}

export function createEmptyAgentUiCache(): AgentUiCache {
  return {
    skills: [],
    skillsLoadedAt: 0,
    modelCatalog: { provider: '', defaultModel: '', models: [] },
    sessionModelId: null,
    selectedProvider: null,
    providers: [],
    providersLoadedAt: 0,
    modelsLoadedAt: 0,
  };
}

/** Per-agent UI caches (skills, models, providers) keyed by agent id. */
export class AgentUiStateStore {
  private readonly caches = new Map<string, AgentUiCache>();

  get(agentId: string): AgentUiCache {
    let cache = this.caches.get(agentId);
    if (!cache) {
      cache = createEmptyAgentUiCache();
      this.caches.set(agentId, cache);
    }
    return cache;
  }

  clear(agentId: string): void {
    this.caches.delete(agentId);
  }
}
