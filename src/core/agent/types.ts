/** Spawn configuration for an ACP agent process. */
export interface AgentSpawnConfig {
  id: string;
  displayName: string;
  command: string;
  args: string[];
  /** Override session cwd for this agent (falls back to acpNakedev.defaultWorkingDirectory / workspace). */
  cwd?: string;
  /** When true, Hermes-specific helpers (skills CLI, /model) are enabled. */
  hermesCompat?: boolean;
  /** Forward IDE MCP config servers to this agent on session/new. Off for Hermes by default. */
  forwardMcp?: boolean;
  /** Extra environment variables when spawning the agent process. */
  env?: Record<string, string>;
}

export interface AgentRegistrySnapshot {
  activeAgentId: string;
  agents: AgentSpawnConfig[];
}
