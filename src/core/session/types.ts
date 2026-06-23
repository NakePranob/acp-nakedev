import type {
  AvailableCommand,
  SessionConfigOption,
  SessionModeState,
} from '@agentclientprotocol/sdk';
import type { McpDisplayEntry } from '../mcpInfo';
import type { UiFeatureFlags } from '../agentCapabilities';
import type { SkillEntry } from '../../utils/skillsLoader';

export interface ActiveSessionInfo {
  sessionId: string;
  agentId: string;
  cwd: string;
  title?: string;
  modes: SessionModeState | null;
  configOptions: SessionConfigOption[] | null;
  availableCommands: AvailableCommand[];
}

export interface AgentListItem {
  id: string;
  name: string;
  current: boolean;
}

export interface SessionCapabilities {
  list: boolean;
  load: boolean;
  resume: boolean;
  delete: boolean;
  close: boolean;
  fork: boolean;
}

export interface SessionPickerEntry {
  id: string;
  label: string;
  description: string;
  source: 'agent' | 'local';
  isActive: boolean;
  canDelete: boolean;
}

export interface SessionPickerState {
  connected: boolean;
  sessions: SessionPickerEntry[];
  canFork: boolean;
  canDelete: boolean;
  canLogout: boolean;
  hasMore: boolean;
  canClearLocal: boolean;
}

export interface UiConfigState {
  agentId: string;
  agentName: string;
  agents: AgentListItem[];
  modes: Array<{ id: string; name: string; current: boolean }>;
  models: Array<{ id: string; name: string; current: boolean }>;
  providers: Array<{ id: string; name: string; current: boolean }>;
  commands: AvailableCommand[];
  skills: SkillEntry[];
  mcpServers: McpDisplayEntry[];
  features: UiFeatureFlags;
  modelSummary: string;
  sessionCapabilities: SessionCapabilities;
}
