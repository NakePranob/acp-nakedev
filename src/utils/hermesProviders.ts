import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { logError } from './logger';

export interface ProviderInfo {
  id: string;
  modelCount: number;
}

type ProviderModelsCache = Record<string, { models?: string[] }>;

function hermesHome(): string {
  return process.env.HERMES_HOME?.trim() || join(homedir(), '.hermes');
}

export async function listHermesProviders(): Promise<ProviderInfo[]> {
  try {
    const raw = await readFile(join(hermesHome(), 'provider_models_cache.json'), 'utf-8');
    const cache = JSON.parse(raw) as ProviderModelsCache;
    return Object.entries(cache)
      .map(([id, entry]) => ({ id, modelCount: entry.models?.length ?? 0 }))
      .filter((p) => p.modelCount > 0)
      .sort((a, b) => a.id.localeCompare(b.id));
  } catch (error) {
    logError('Failed to list Hermes providers', error);
    return [];
  }
}

export async function loadModelsForProvider(providerId: string): Promise<Array<{ id: string; name: string }>> {
  try {
    const raw = await readFile(join(hermesHome(), 'provider_models_cache.json'), 'utf-8');
    const cache = JSON.parse(raw) as ProviderModelsCache;
    const models = cache[providerId]?.models ?? [];
    return models.map((id) => ({ id, name: id }));
  } catch {
    return [];
  }
}
