import * as vscode from 'vscode';
import { spawn, type ChildProcess } from 'node:child_process';
import type {
  CreateTerminalRequest,
  CreateTerminalResponse,
  KillTerminalRequest,
  KillTerminalResponse,
  ReleaseTerminalRequest,
  ReleaseTerminalResponse,
  TerminalOutputRequest,
  TerminalOutputResponse,
  WaitForTerminalExitRequest,
  WaitForTerminalExitResponse,
} from '@agentclientprotocol/sdk';
import { log, logError } from '../utils/logger';

interface ManagedTerminal {
  process: ChildProcess;
  output: string;
  truncated: boolean;
  outputByteLimit: number;
  exitCode: number | null;
  exitSignal: string | null;
  exited: boolean;
  exitPromise: Promise<void>;
}

export class TerminalHandler {
  private terminals = new Map<string, ManagedTerminal>();
  private nextId = 1;

  async createTerminal(params: CreateTerminalRequest): Promise<CreateTerminalResponse> {
    const terminalId = `term_${this.nextId++}`;
    const outputByteLimit = params.outputByteLimit ?? 1024 * 1024;

    log(`createTerminal: ${params.command} ${(params.args ?? []).join(' ')}`);

    const env: Record<string, string> = { ...process.env } as Record<string, string>;
    for (const v of params.env ?? []) {
      env[v.name] = v.value;
    }

    const child = spawn(params.command, params.args ?? [], {
      cwd: params.cwd ?? undefined,
      env,
      shell: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    let output = '';
    let truncated = false;

    const appendOutput = (data: Buffer) => {
      output += data.toString();
      const byteLength = Buffer.byteLength(output, 'utf-8');
      if (byteLength > outputByteLimit) {
        let cutPoint = 0;
        let bytes = 0;
        const excess = byteLength - outputByteLimit;
        for (let i = 0; i < output.length; i++) {
          bytes += Buffer.byteLength(output[i], 'utf-8');
          if (bytes >= excess) {
            cutPoint = i + 1;
            break;
          }
        }
        output = output.substring(cutPoint);
        truncated = true;
      }
    };

    child.stdout?.on('data', appendOutput);
    child.stderr?.on('data', appendOutput);

    const exitPromise = new Promise<void>((resolve) => {
      child.on('close', (code, signal) => {
        const managed = this.terminals.get(terminalId);
        if (managed) {
          managed.exitCode = code;
          managed.exitSignal = signal;
          managed.exited = true;
          managed.output = output;
          managed.truncated = truncated;
        }
        resolve();
      });
      child.on('error', () => resolve());
    });

    const writeEmitter = new vscode.EventEmitter<string>();
    const pty: vscode.Pseudoterminal = {
      onDidWrite: writeEmitter.event,
      open() {
        writeEmitter.fire(`$ ${params.command} ${(params.args ?? []).join(' ')}\r\n`);
      },
      close() {},
    };

    vscode.window.createTerminal({ name: `Hermes: ${params.command}`, pty }).show(true);

    child.stdout?.on('data', (data: Buffer) => {
      writeEmitter.fire(data.toString().replace(/\n/g, '\r\n'));
    });
    child.stderr?.on('data', (data: Buffer) => {
      writeEmitter.fire(data.toString().replace(/\n/g, '\r\n'));
    });

    const managed: ManagedTerminal = {
      process: child,
      output: '',
      truncated: false,
      outputByteLimit,
      exitCode: null,
      exitSignal: null,
      exited: false,
      exitPromise,
    };

    const timer = setInterval(() => {
      managed.output = output;
      managed.truncated = truncated;
    }, 100);

    child.on('close', () => clearInterval(timer));
    this.terminals.set(terminalId, managed);

    return { terminalId };
  }

  async terminalOutput(params: TerminalOutputRequest): Promise<TerminalOutputResponse> {
    const managed = this.terminals.get(params.terminalId);
    if (!managed) {
      throw new Error(`Terminal not found: ${params.terminalId}`);
    }

    const response: TerminalOutputResponse = {
      output: managed.output,
      truncated: managed.truncated,
    };

    if (managed.exited) {
      response.exitStatus = {
        exitCode: managed.exitCode,
        signal: managed.exitSignal,
      };
    }

    return response;
  }

  async waitForTerminalExit(
    params: WaitForTerminalExitRequest,
  ): Promise<WaitForTerminalExitResponse> {
    const managed = this.terminals.get(params.terminalId);
    if (!managed) {
      throw new Error(`Terminal not found: ${params.terminalId}`);
    }
    await managed.exitPromise;
    return { exitCode: managed.exitCode, signal: managed.exitSignal };
  }

  async killTerminal(params: KillTerminalRequest): Promise<KillTerminalResponse> {
    const managed = this.terminals.get(params.terminalId);
    if (!managed) {
      throw new Error(`Terminal not found: ${params.terminalId}`);
    }
    try {
      managed.process.kill('SIGTERM');
    } catch (error) {
      logError(`Failed to kill terminal ${params.terminalId}`, error);
    }
    return {};
  }

  async releaseTerminal(params: ReleaseTerminalRequest): Promise<ReleaseTerminalResponse> {
    const managed = this.terminals.get(params.terminalId);
    if (!managed) {
      throw new Error(`Terminal not found: ${params.terminalId}`);
    }
    if (!managed.exited) {
      try {
        managed.process.kill('SIGTERM');
      } catch {
        // ignore
      }
    }
    this.terminals.delete(params.terminalId);
    return {};
  }

  dispose(): void {
    for (const [, managed] of this.terminals) {
      try {
        if (!managed.exited) {
          managed.process.kill('SIGKILL');
        }
      } catch {
        // ignore
      }
    }
    this.terminals.clear();
  }
}
