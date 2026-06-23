import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { log, logError } from './logger';

export { parseModelCommandOutput } from './parseModelOutput';

export interface HermesModelCatalog {
  provider: string;
  defaultModel: string;
  models: Array<{ id: string; name: string }>;
}

function hermesHome(): string {
  return process.env.HERMES_HOME?.trim() || join(homedir(), '.hermes');
}

function parseConfigYaml(content: string): { provider: string; defaultModel: string } {
  const provider = content.match(/^\s+provider:\s*(\S+)\s*$/m)?.[1]?.trim() ?? '';
  const defaultModel = content.match(/^\s+default:\s*(\S+)\s*$/m)?.[1]?.trim() ?? '';
  return { provider, defaultModel };
}

type ProviderModelsCache = Record<string, { models?: string[] }>;

export async function loadHermesModelCatalog(): Promise<HermesModelCatalog> {
  const home = hermesHome();
  let provider = '';
  let defaultModel = '';

  try {
    const configYaml = await readFile(join(home, 'config.yaml'), 'utf-8');
    const parsed = parseConfigYaml(configYaml);
    provider = parsed.provider;
    defaultModel = parsed.defaultModel;
  } catch (error) {
    logError('Failed to read Hermes config.yaml for models', error);
  }

  const models: HermesModelCatalog['models'] = [];

  try {
    const cacheRaw = await readFile(join(home, 'provider_models_cache.json'), 'utf-8');
    const cache = JSON.parse(cacheRaw) as ProviderModelsCache;
    const providerModels = provider ? cache[provider]?.models : undefined;

    if (providerModels?.length) {
      for (const id of providerModels) {
        models.push({ id, name: id });
      }
    } else {
      for (const entry of Object.values(cache)) {
        for (const id of entry.models ?? []) {
          if (!models.some((m) => m.id === id)) {
            models.push({ id, name: id });
          }
        }
      }
    }
  } catch (error) {
    logError('Failed to read Hermes provider_models_cache.json', error);
  }

  models.sort((a, b) => a.name.localeCompare(b.name));
  log(`Loaded ${models.length} models for provider ${provider || '(all)'}`);
  return { provider, defaultModel, models };
}
