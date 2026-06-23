/** Spawn configuration for an ACP agent process. */
export interface AgentSpawnConfig {
  id: string;
  displayName: string;
  command: string;
  args: string[];
  /** Override session cwd for this agent (falls back to hermes.cwd / workspace). */
  cwd?: string;
  /** When true, Hermes-specific helpers (skills CLI, /model) are enabled. */
  hermesCompat?: boolean;
  /** Forward `.cursor/mcp.json` servers to this agent on session/new. Off for Hermes by default. */
  forwardMcp?: boolean;
}

export interface AgentRegistrySnapshot {
  activeAgentId: string;
  agents: AgentSpawnConfig[];
}
