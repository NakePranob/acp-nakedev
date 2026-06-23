import type { ChildProcess } from 'node:child_process';
import { AgentManager } from './agentManager';
import { ConnectionManager } from './connectionManager';
import type { SessionUpdateHandler } from '../handlers/sessionUpdate';

/** One spawned agent process + ACP connection. */
export class AgentRuntime {
  readonly agentManager = new AgentManager();
  readonly connectionManager: ConnectionManager;

  constructor(sessionUpdateHandler: SessionUpdateHandler) {
    this.connectionManager = new ConnectionManager(sessionUpdateHandler);
  }

  isConnected(): boolean {
    return this.connectionManager.getConnection() !== null;
  }

  async connect(process: ChildProcess): Promise<void> {
    await this.connectionManager.connect(process);
  }

  dispose(): void {
    this.agentManager.kill();
    this.connectionManager.dispose();
  }
}
