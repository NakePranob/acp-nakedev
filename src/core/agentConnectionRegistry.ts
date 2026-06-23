import { getAgentRegistry } from './agent/registry';
import type { AgentSpawnConfig } from './agent/types';
import { AgentRuntime } from './agentRuntime';
import type { SessionUpdateHandler } from '../handlers/sessionUpdate';

export class AgentConnectionRegistry {
  private runtimes = new Map<string, AgentRuntime>();
  private activeAgentId: string;

  constructor(
    private readonly sessionUpdateHandler: SessionUpdateHandler,
    activeAgentId?: string,
  ) {
    this.activeAgentId = activeAgentId ?? getAgentRegistry().activeAgentId;
  }

  getActiveAgentId(): string {
    return this.activeAgentId;
  }

  setActiveAgentId(agentId: string): void {
    if (!getAgentRegistry().agents.some((a) => a.id === agentId)) {
      throw new Error(`Unknown agent: ${agentId}`);
    }
    this.activeAgentId = agentId;
  }

  getActiveAgent(): AgentSpawnConfig {
    const registry = getAgentRegistry();
    return registry.agents.find((a) => a.id === this.activeAgentId) ?? registry.agents[0];
  }

  getActiveRuntime(): AgentRuntime {
    return this.getRuntime(this.activeAgentId);
  }

  getRuntime(agentId: string): AgentRuntime {
    let runtime = this.runtimes.get(agentId);
    if (!runtime) {
      runtime = new AgentRuntime(this.sessionUpdateHandler);
      this.runtimes.set(agentId, runtime);
    }
    return runtime;
  }

  disposeAll(): void {
    for (const runtime of this.runtimes.values()) {
      runtime.dispose();
    }
    this.runtimes.clear();
  }
}
