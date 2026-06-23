import type { SessionConfigOption } from '@agentclientprotocol/sdk';
import type { PromptCapabilities } from '@agentclientprotocol/sdk';
import type { AgentSpawnConfig } from './agent/types';
import type { ActiveSessionInfo } from './sessionManager';

export interface UiFeatureFlags {
  showModel: boolean;
  showProvider: boolean;
  showEditMode: boolean;
  showTools: boolean;
  showSkills: boolean;
  modelViaCommand: boolean;
  attachImage: boolean;
  attachAudio: boolean;
  attachTextFile: boolean;
  attachBinaryFile: boolean;
}

const EDIT_MODE_LABELS: Record<string, string> = {
  default: 'Ask before edits',
  'accept-edits': 'Accept all edits',
  'dont-ask': "Don't ask",
  accept_edits: 'Accept all edits',
  dont_ask: "Don't ask",
};

export function friendlyEditModeName(id: string, fallbackName: string): string {
  return EDIT_MODE_LABELS[id.toLowerCase()] ?? fallbackName;
}

export function resolveUiFeatures(
  agent: AgentSpawnConfig,
  session: ActiveSessionInfo | null,
  agentCaps?: { promptCapabilities?: PromptCapabilities | null },
  connected = false,
  hermesSkillCount = 0,
): UiFeatureFlags {
  const hasConfigModel = Boolean(
    session?.configOptions?.some((o) => o.category === 'model' && o.type === 'select'),
  );
  const hasConfigMode = Boolean(
    session?.configOptions?.some((o) => o.category === 'mode' && o.type === 'select'),
  );
  const hasLegacyModes = Boolean(session?.modes?.availableModes?.length);
  const hasCommands = Boolean(session?.availableCommands?.length);
  const hermes = Boolean(agent.hermesCompat);

  const modelViaCommand = hermes && connected && !hasConfigModel;
  const showModel = hasConfigModel || modelViaCommand;
  const showProvider = modelViaCommand;
  const showEditMode = hasConfigMode || hasLegacyModes;
  const showSkills = hermes && hermesSkillCount > 0;
  const showTools = showSkills || hasCommands;

  const promptCaps = agentCaps?.promptCapabilities;
  const attach = connected
    ? {
        image: Boolean(promptCaps?.image),
        audio: Boolean(promptCaps?.audio),
        textFile: Boolean(promptCaps?.embeddedContext),
        binaryFile: true,
      }
    : hermes
      ? { image: true, audio: false, textFile: true, binaryFile: true }
      : { image: false, audio: false, textFile: false, binaryFile: false };

  return {
    showModel,
    showProvider,
    showEditMode,
    showTools,
    showSkills,
    modelViaCommand,
    attachImage: attach.image,
    attachAudio: attach.audio,
    attachTextFile: attach.textFile,
    attachBinaryFile: attach.binaryFile,
  };
}

export function flattenConfigSelect(
  options: SessionConfigOption[] | null | undefined,
  category: 'mode' | 'model',
): Array<{ id: string; name: string; current: boolean }> {
  const result: Array<{ id: string; name: string; current: boolean }> = [];
  if (!options?.length) {
    return result;
  }

  for (const option of options) {
    if (option.type !== 'select' || option.category !== category) {
      continue;
    }
    const flatOptions = option.options.flatMap((entry) =>
      'options' in entry ? entry.options : [entry],
    );
    for (const value of flatOptions) {
      const name =
        category === 'mode'
          ? friendlyEditModeName(value.value, value.name)
          : value.name;
      result.push({
        id: value.value,
        name,
        current: value.value === option.currentValue,
      });
    }
  }
  return result;
}
