import { randomUUID } from 'node:crypto';

import type { PendingChange } from '@shared/database-changes.js';
import { AppError } from '../../../app-error.js';
import { notWhollyUndone, toChangeError } from './change-errors.js';
import type { InspectedChange } from './inspect-change.js';
import { refuse, type Quoting } from './sql-tokens.js';
import type { Transactions } from './transactions.js';
import type { WriteConnection } from './write-connection.js';

export type ChangeLimits = { statementMilliseconds: number; pendingMilliseconds: number };
type Waiting = { changeId: string; connection: WriteConnection; timer: NodeJS.Timeout; deadline: number };
type Command = {
  database: string | null;
  /** Checks the text once more, by the rules of the very connection that runs it. */
  inspect: (quoting: Quoting) => InspectedChange;
};

const PREPARE_MS = 15_000;

/** One change at a time that was run, and is not decided yet. Undoing it is what happens by itself. */
export class PendingChangeKeeper {
  private isTaken = false;
  private waiting: Waiting | null = null;
  /** The one before, which is decided but not yet gone from the server. */
  private ending: Promise<boolean> | null = null;

  constructor(
    private readonly transactions: Transactions,
    private readonly limits: ChangeLimits,
  ) {}

  async run({ database, inspect }: Command): Promise<PendingChange> {
    await this.ending;
    if (this.isTaken) refuse('Another change is still waiting. Keep it or undo it first.');
    this.isTaken = true;
    let connection: WriteConnection | null = null;
    try {
      connection = await this.transactions.start(database);
      const { sql, countsTwice } = await connection.during(async (session) => {
        await session.begin();
        return inspect(await session.quoting());
      }, PREPARE_MS);
      const startedAt = performance.now();
      const affectedRows = await connection.during((session) => session.run(sql), this.limits.statementMilliseconds);
      const milliseconds = Math.round(performance.now() - startedAt);
      await connection.during((session) => session.assertStillOpen(), PREPARE_MS);
      return { changeId: this.wait(connection), affectedRows, countsTwice, milliseconds };
    } catch (error) {
      const isWhole = connection ? await this.transactions.end(connection) : true;
      this.isTaken = false;
      throw isWhole ? toChangeError(error) : notWhollyUndone(toChangeError(error));
    }
  }

  async finish(changeId: string, isKept: boolean): Promise<void> {
    // Timers stand still while the computer sleeps, but the clock of the user goes on.
    const isLate = this.waiting !== null && Date.now() >= this.waiting.deadline;
    const connection = this.take(changeId);
    if (connection && isLate) await this.release(connection);
    if (!connection || isLate) throw new AppError('DATABASE_CHANGE_EXPIRED', 'This change was undone already');
    if (!isKept) {
      if (!(await this.release(connection))) throw notWhollyUndone();
      return;
    }
    const failure = await connection.commit().then(
      () => null,
      (error: unknown) => toChangeError(error),
    );
    const isWhole = await this.release(connection);
    if (failure) throw isWhole ? failure : notWhollyUndone(failure);
  }

  /** The connection itself is closed together with all the others. */
  dispose(): void {
    if (this.waiting) this.take(this.waiting.changeId);
  }

  private wait(connection: WriteConnection): string {
    const changeId = randomUUID();
    const undo = (): void => {
      if (this.take(changeId)) void this.release(connection);
    };
    const { pendingMilliseconds } = this.limits;
    const deadline = Date.now() + pendingMilliseconds;
    this.waiting = { changeId, connection, deadline, timer: setTimeout(undo, pendingMilliseconds) };
    // The server undid it when it lost us. It must not look as if it could still be kept.
    connection.onClosed(undo);
    return changeId;
  }

  /** Whoever takes it decides. Nobody else can after that. */
  private take(changeId: string): WriteConnection | null {
    if (this.waiting?.changeId !== changeId) return null;
    const { connection, timer } = this.waiting;
    clearTimeout(timer);
    this.waiting = null;
    return connection;
  }

  /** Answers whether everything was undone that was not kept. */
  private async release(connection: WriteConnection): Promise<boolean> {
    this.ending = this.transactions.end(connection);
    const isWhole = await this.ending;
    this.ending = null;
    this.isTaken = false;
    return isWhole;
  }
}
