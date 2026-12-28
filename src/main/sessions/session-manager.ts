import { randomUUID } from 'node:crypto';

import type { ClientChannel } from 'ssh2';

import type { SftpSession } from '../ssh/sftp-session.js';
import { SshConnection, type ConnectOptions, type TerminalSize, type TunnelTarget } from '../ssh/ssh-connection.js';
import { AppError } from '../app-error.js';

type SessionEvents = {
  onData: (sessionId: string, data: Uint8Array) => void;
  /** Lost means that neither the user nor the shell ended it, so connecting again makes sense. */
  onClosed: (sessionId: string, wasLost: boolean) => void;
};

type Session = {
  hostId: string;
  /** As it was when connecting. The saved host may have been edited since. */
  name: string;
  connection: SshConnection;
  shell: ClientChannel | null;
  /** The latest one the page asked for, also while the terminal is still opening. */
  size: TerminalSize | null;
  sftp: Promise<SftpSession> | null;
  unacknowledgedBytes: number;
  hasEnded: boolean;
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
    const session: Session = {
      hostId: options.host.id,
      name: `“${options.host.label}” (${options.host.username}@${options.host.hostname})`,
      connection,
      shell: null,
      size: null,
      sftp: null,
      unacknowledgedBytes: 0,
      hasEnded: false,
    };
    this.sessions.set(sessionId, session);
    connection.onClose(() => {
      this.sessions.delete(sessionId);
      this.events.onClosed(sessionId, !session.hasEnded);
    });
    return sessionId;
  }

  async openTerminal(sessionId: string, size: TerminalSize): Promise<void> {
    const session = this.require(sessionId);
    session.size = size;
    const shell = await session.connection.openShell(size);
    session.shell = shell;
    if (session.size !== size) this.resize(sessionId, session.size);
    const forward = (data: Buffer): void => {
      session.unacknowledgedBytes += data.length;
      if (session.unacknowledgedBytes > PAUSE_ABOVE_BYTES) shell.pause();
      this.events.onData(sessionId, data);
    };
    shell.on('data', forward);
    shell.stderr.on('data', forward);
    // For example a key pressed while the shell is ending. 'close' follows.
    shell.on('error', () => undefined);
    // Sent only when the shell ends by itself, for example after "exit". A restart sends no code.
    shell.on('exit', (code: number | null) => {
      session.hasEnded = code !== null;
    });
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
    const { shell } = this.require(sessionId);
    // Reported instead of ignored, so a shared command never looks delivered when it was not.
    if (!shell) throw new AppError('SESSION_NOT_FOUND', 'The terminal is not open yet');
    shell.write(data);
  }

  resize(sessionId: string, size: TerminalSize): void {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    session.size = size;
    session.shell?.setWindow(size.rows, size.columns, 0, 0);
  }

  /** Opened on first use, then shared by every file operation of the session. */
  files(sessionId: string): Promise<SftpSession> {
    const session = this.require(sessionId);
    if (session.sftp) return session.sftp;
    const opening = session.connection.openSftp();
    session.sftp = opening;
    // The next file operation opens a new one. A later one may already be in place by then.
    const forget = (): void => {
      if (session.sftp === opening) session.sftp = null;
    };
    opening.then((sftp) => {
      sftp.onClose(forget);
    }, forget);
    return opening;
  }

  /** A channel of its own, for work that can be stopped without breaking anything else. */
  openFiles(sessionId: string): Promise<SftpSession> {
    return this.require(sessionId).connection.openSftp();
  }

  openTunnel(sessionId: string, target: TunnelTarget): Promise<ClientChannel> {
    return this.require(sessionId).connection.openTunnel(target);
  }

  hostIdOf(sessionId: string): string {
    return this.require(sessionId).hostId;
  }

  /** For questions about this very server, when several are open. */
  nameOf(sessionId: string): string {
    return this.require(sessionId).name;
  }

  close(sessionId: string): void {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    session.hasEnded = true;
    session.connection.close();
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
