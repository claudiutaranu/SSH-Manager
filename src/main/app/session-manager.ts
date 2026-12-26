import { randomUUID } from 'node:crypto';

import type { ClientChannel } from 'ssh2';

import type { SftpSession } from '../ssh/sftp-session.js';
import { SshConnection, type ConnectOptions, type TerminalSize } from '../ssh/ssh-connection.js';
import { AppError } from './app-error.js';

export type SessionEvents = {
  onData: (sessionId: string, data: Uint8Array) => void;
  onClosed: (sessionId: string) => void;
};

type Session = {
  connection: SshConnection;
  shell: ClientChannel | null;
  sftp: Promise<SftpSession> | null;
  unacknowledgedBytes: number;
};

/** A command that prints without end would otherwise fill the memory faster than it can be drawn. */
const PAUSE_ABOVE_BYTES = 1024 * 1024;
const RESUME_BELOW_BYTES = 256 * 1024;

export class SessionManager {
  private readonly sessions = new Map<string, Session>();
  private readonly events: SessionEvents;

  constructor(events: SessionEvents) {
    this.events = events;
  }

  async connect(options: ConnectOptions): Promise<string> {
    const connection = await SshConnection.open(options);
    const sessionId = randomUUID();
    this.sessions.set(sessionId, { connection, shell: null, sftp: null, unacknowledgedBytes: 0 });
    connection.onClose(() => {
      this.sessions.delete(sessionId);
      this.events.onClosed(sessionId);
    });
    return sessionId;
  }

  async openTerminal(sessionId: string, size: TerminalSize): Promise<void> {
    const session = this.require(sessionId);
    const shell = await session.connection.openShell(size);
    session.shell = shell;
    const forward = (data: Buffer): void => {
      session.unacknowledgedBytes += data.length;
      if (session.unacknowledgedBytes > PAUSE_ABOVE_BYTES) shell.pause();
      this.events.onData(sessionId, data);
    };
    shell.on('data', forward);
    shell.stderr.on('data', forward);
    shell.on('close', () => {
      session.connection.close();
    });
  }

  acknowledge(sessionId: string, bytes: number): void {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    session.unacknowledgedBytes = Math.max(0, session.unacknowledgedBytes - bytes);
    if (session.unacknowledgedBytes < RESUME_BELOW_BYTES) session.shell?.resume();
  }

  write(sessionId: string, data: string): void {
    this.require(sessionId).shell?.write(data);
  }

  resize(sessionId: string, { columns, rows }: TerminalSize): void {
    this.sessions.get(sessionId)?.shell?.setWindow(rows, columns, 0, 0);
  }

  /** Opened on first use, then shared by every file operation of the session. */
  files(sessionId: string): Promise<SftpSession> {
    const session = this.require(sessionId);
    session.sftp ??= session.connection.openSftp().catch((error: unknown) => {
      session.sftp = null;
      throw error;
    });
    return session.sftp;
  }

  close(sessionId: string): void {
    this.sessions.get(sessionId)?.connection.close();
  }

  closeAll(): void {
    for (const { connection } of this.sessions.values()) connection.close();
  }

  private require(sessionId: string): Session {
    const session = this.sessions.get(sessionId);
    if (!session) throw new AppError('SESSION_NOT_FOUND', 'The connection is closed');
    return session;
  }
}
