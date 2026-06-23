import {
  ClientSideConnection,
  ndJsonStream,
  PROTOCOL_VERSION,
  type Agent,
  type InitializeResponse,
} from '@agentclientprotocol/sdk';
import type { Stream } from '@agentclientprotocol/sdk/dist/stream.js';
import type { ChildProcess } from 'node:child_process';
import { Readable, Writable } from 'node:stream';
import { AcpClientImpl } from './acpClient';
import { FileSystemHandler } from '../handlers/fileSystem';
import { PermissionHandler } from '../handlers/permission';
import { ElicitationHandler } from '../handlers/elicitation';
import { SessionUpdateHandler } from '../handlers/sessionUpdate';
import { TerminalHandler } from '../handlers/terminal';
import { log, logError, logTraffic } from '../utils/logger';
import { version as extensionVersion } from '../../package.json';

export interface ConnectionInfo {
  connection: ClientSideConnection;
  client: AcpClientImpl;
  initResponse: InitializeResponse;
}

export class ConnectionManager {
  private connectionInfo: ConnectionInfo | null = null;
  private terminalHandler = new TerminalHandler();
  private permissionHandler = new PermissionHandler();
  private elicitationHandler = new ElicitationHandler();

  constructor(private readonly sessionUpdateHandler: SessionUpdateHandler) {}

  getElicitationHandler(): ElicitationHandler {
    return this.elicitationHandler;
  }

  getPermissionHandler(): PermissionHandler {
    return this.permissionHandler;
  }

  cancelSessionWork(sessionId: string): void {
    this.permissionHandler.cancelPendingForSession(sessionId);
    this.elicitationHandler.cancelForSession(sessionId);
  }

  async connect(process: ChildProcess): Promise<ConnectionInfo> {
    if (!process.stdout || !process.stdin) {
      throw new Error('Hermes process missing stdio streams');
    }

    const readable = Readable.toWeb(process.stdout) as ReadableStream<Uint8Array>;
    const writable = Writable.toWeb(process.stdin) as WritableStream<Uint8Array>;
    const stream = this.tapStream(ndJsonStream(writable, readable));

    const fsHandler = new FileSystemHandler();
    const permissionHandler = this.permissionHandler;
    const elicitationHandler = this.elicitationHandler;
    const client = new AcpClientImpl(
      fsHandler,
      this.terminalHandler,
      permissionHandler,
      elicitationHandler,
      this.sessionUpdateHandler,
    );

    const connection = new ClientSideConnection((agent: Agent) => {
      client.setAgent(agent);
      return client;
    }, stream);

    log('Initializing ACP connection');
    const initResponse = await connection.initialize({
      protocolVersion: PROTOCOL_VERSION,
      clientInfo: {
        name: 'acp-nakedev',
        version: extensionVersion,
      },
      clientCapabilities: {
        fs: {
          readTextFile: true,
          writeTextFile: true,
        },
        terminal: true,
        plan: {},
        elicitation: { form: {}, url: {} },
      },
    });

    log(
      `Connected to agent: ${initResponse.agentInfo?.name ?? 'unknown'} v${initResponse.agentInfo?.version ?? '?'}`,
    );

    this.connectionInfo = { connection, client, initResponse };
    return this.connectionInfo;
  }

  getConnection(): ConnectionInfo | null {
    return this.connectionInfo;
  }

  clear(): void {
    this.connectionInfo = null;
  }

  dispose(): void {
    this.terminalHandler.dispose();
    this.connectionInfo = null;
  }

  private tapStream(stream: Stream): Stream {
    const sendTap = new TransformStream({
      transform(chunk: unknown, controller: TransformStreamDefaultController<unknown>) {
        logTraffic('send', chunk);
        controller.enqueue(chunk);
      },
    });

    const recvTap = new TransformStream({
      transform(chunk: unknown, controller: TransformStreamDefaultController<unknown>) {
        logTraffic('recv', chunk);
        controller.enqueue(chunk);
      },
    });

    void sendTap.readable.pipeTo(stream.writable).catch((error) => {
      logError('Traffic tap send pipe error', error);
    });
    void stream.readable.pipeTo(recvTap.writable).catch((error) => {
      logError('Traffic tap recv pipe error', error);
    });

    return {
      writable: sendTap.writable,
      readable: recvTap.readable as Stream['readable'],
    };
  }
}
