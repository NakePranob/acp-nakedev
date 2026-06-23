import { spawn, type ChildProcess } from 'node:child_process';
import { getHermesSpawnEnv, resolveAgentCommand } from '../utils/hermesPath';
import { log, logError } from '../utils/logger';

export interface AgentConfig {
  command: string;
  args: string[];
  cwd?: string;
  hermesCompat?: boolean;
  env?: Record<string, string>;
}

export class AgentManager {
  private process: ChildProcess | null = null;
  onProcessExit: ((code: number | null, signal: NodeJS.Signals | null) => void) | null = null;

  spawn(config: AgentConfig): ChildProcess {
    this.kill();

    const command = resolveAgentCommand(config.command, Boolean(config.hermesCompat));
    const spawnEnv = { ...getHermesSpawnEnv(), ...config.env };

    log(`Spawning: ${command} ${config.args.join(' ')}`);

    const child =
      process.platform === 'win32'
        ? spawn(command, config.args, {
            stdio: ['pipe', 'pipe', 'pipe'],
            cwd: config.cwd,
            env: spawnEnv,
            shell: true,
          })
        : spawn(command, config.args, {
            stdio: ['pipe', 'pipe', 'pipe'],
            cwd: config.cwd,
            env: spawnEnv,
          });

    child.stderr?.on('data', (data: Buffer) => {
      const line = data.toString().trim();
      if (line) {
        log(`[hermes stderr] ${line}`);
      }
    });

    child.on('error', (error) => {
      logError('Hermes process error', error);
    });

    child.on('close', (code, signal) => {
      log(`Hermes exited (code=${code}, signal=${signal})`);
      this.process = null;
      this.onProcessExit?.(code, signal);
    });

    this.process = child;
    return child;
  }

  getProcess(): ChildProcess | null {
    return this.process;
  }

  kill(): void {
    if (!this.process) {
      return;
    }
    log('Stopping agent process');
    this.onProcessExit = null;
    try {
      this.process.kill('SIGTERM');
      setTimeout(() => {
        if (this.process && this.process.exitCode === null) {
          this.process.kill('SIGKILL');
        }
      }, 5000);
    } catch (error) {
      logError('Failed to kill Hermes process', error);
    }
    this.process = null;
  }

  dispose(): void {
    this.kill();
  }
}
