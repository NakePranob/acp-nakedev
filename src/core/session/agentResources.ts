import type { AgentSpawnConfig } from '../agent/types';
import type { McpDisplayEntry } from '../mcpInfo';
import { listMcpForDisplay } from '../mcpInfo';
import { AgentUiStateStore } from '../agentUiState';
import { loadHermesModelCatalog } from '../../utils/modelsLoader';
import { listHermesProviders, loadModelsForProvider } from '../../utils/hermesProviders';
import { listHermesSkills } from '../../utils/skillsLoader';

export class AgentResourceService {
  private mcpDisplay: McpDisplayEntry[] = [];
  private mcpLoadedAt = 0;

  constructor(
    private readonly agentUi: AgentUiStateStore,
    private readonly getAgent: () => AgentSpawnConfig,
    private readonly onChange: () => void,
  ) {}

  getMcpDisplay(): McpDisplayEntry[] {
    return this.mcpDisplay;
  }

  async refreshSkills(): Promise<void> {
    const agent = this.getAgent();
    const cache = this.agentUi.get(agent.id);
    if (!agent.hermesCompat) {
      cache.skills = [];
      cache.skillsLoadedAt = Date.now();
      this.onChange();
      return;
    }
    cache.skills = await listHermesSkills(agent.command);
    cache.skillsLoadedAt = Date.now();
    this.onChange();
  }

  async ensureSkillsLoaded(): Promise<void> {
    const agent = this.getAgent();
    const cache = this.agentUi.get(agent.id);
    if (Date.now() - cache.skillsLoadedAt < 60_000 && cache.skills.length) {
      return;
    }
    await this.refreshSkills();
  }

  async refreshModels(): Promise<void> {
    const agent = this.getAgent();
    const cache = this.agentUi.get(agent.id);
    if (!agent.hermesCompat) {
      cache.modelCatalog = { provider: '', defaultModel: '', models: [] };
      cache.modelsLoadedAt = Date.now();
      this.onChange();
      return;
    }

    cache.modelCatalog = await loadHermesModelCatalog();
    const provider = cache.selectedProvider ?? cache.modelCatalog.provider;
    cache.selectedProvider = provider;
    const providerModels = provider ? await loadModelsForProvider(provider) : [];
    cache.modelCatalog.models = providerModels.length
      ? providerModels
      : cache.modelCatalog.models;
    cache.sessionModelId = cache.sessionModelId ?? cache.modelCatalog.defaultModel ?? null;
    cache.modelsLoadedAt = Date.now();
    this.onChange();
  }

  async ensureModelsLoaded(): Promise<void> {
    const agent = this.getAgent();
    const cache = this.agentUi.get(agent.id);
    if (Date.now() - cache.modelsLoadedAt < 60_000 && cache.modelCatalog.models.length) {
      return;
    }
    await this.refreshModels();
  }

  async ensureProvidersLoaded(): Promise<void> {
    const agent = this.getAgent();
    const cache = this.agentUi.get(agent.id);
    if (cache.providers.length && Date.now() - cache.providersLoadedAt < 300_000) {
      return;
    }
    cache.providers = await listHermesProviders();
    cache.providersLoadedAt = Date.now();
  }

  async setProvider(providerId: string): Promise<void> {
    const agent = this.getAgent();
    if (!agent.hermesCompat) {
      return;
    }

    const cache = this.agentUi.get(agent.id);
    cache.selectedProvider = providerId;
    const models = await loadModelsForProvider(providerId);
    cache.modelCatalog.models = models;
    cache.modelsLoadedAt = Date.now();
    this.onChange();
  }

  async refreshMcpDisplay(): Promise<void> {
    const agent = this.getAgent();
    this.mcpDisplay = await listMcpForDisplay(agent);
    this.mcpLoadedAt = Date.now();
    this.onChange();
  }

  async ensureMcpLoaded(): Promise<void> {
    if (Date.now() - this.mcpLoadedAt < 120_000 && this.mcpDisplay.length) {
      return;
    }
    await this.refreshMcpDisplay();
  }

  async refreshAll(): Promise<void> {
    await this.ensureProvidersLoaded();
    await Promise.all([this.refreshSkills(), this.refreshModels(), this.refreshMcpDisplay()]);
  }
}
