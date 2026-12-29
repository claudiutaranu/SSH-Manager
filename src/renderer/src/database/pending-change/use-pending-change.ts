import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';

import type { DatabaseRef } from '@shared/database.js';
import { PENDING_CHANGE_SECONDS, type PendingChange } from '@shared/database-changes.js';
import { request, RequestError } from '../../api/api-client.js';
import { useMarkUnsaved } from '../unsaved-changes.js';
import { secondsUntil, type ChangeOutcome } from './change-texts.js';
import { refreshRows } from './refresh-rows.js';

/** Remembers the connection it was run on, the only one that can finish it. */
type Undecided = PendingChange & { ref: DatabaseRef; endsAt: number };

/** The number of rows is null when the server did not count them one by one. */
export type ChangeState =
  | { step: 'idle' }
  | { step: 'running' }
  | { step: 'undecided'; change: Undecided; secondsLeft: number }
  | { step: 'finishing'; change: Undecided; isKept: boolean }
  | { step: 'finished'; outcome: ChangeOutcome; affectedRows: number | null }
  /** The command or "Keep" was refused, or not all could be undone. The error says exactly what is so now. */
  | { step: 'refused'; error: Error }
  /** Nobody knows for sure how it ended. */
  | { step: 'unclear'; error: Error; isKept: boolean };

export type PendingChangeControls = {
  state: ChangeState;
  run: (command: { database: string | null; sql: string }) => void;
  finish: (isKept: boolean) => void;
  /** Takes the last outcome off the screen. */
  clear: () => void;
};

const IDLE: ChangeState = { step: 'idle' };
/** More often than the seconds change, so none of them is skipped. */
const TICK_MS = 250;
const PENDING_MS = PENDING_CHANGE_SECONDS * 1000;

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error('Unknown problem');
}

function ended(outcome: ChangeOutcome, affectedRows: number | null = 0): ChangeState {
  return { step: 'finished', outcome, affectedRows };
}

function sendFinish({ ref, changeId }: Undecided, isKept: boolean): Promise<unknown> {
  return request('database:finish-change', { ...ref, changeId, isKept });
}

/** When this fails, the main process undoes the change by itself at the end of its time. */
function undoQuietly(change: Undecided): void {
  sendFinish(change, false).catch(() => undefined);
}

/** One INSERT, UPDATE or DELETE from its start until the user keeps or undoes it. */
export function usePendingChange({ sessionId, loginId }: DatabaseRef): PendingChangeControls {
  const queryClient = useQueryClient();
  const [state, setState] = useState<ChangeState>(IDLE);
  const isRunningRef = useRef(false);
  /** Whoever takes the change out of here decides it, so it can never be decided twice. */
  const undecidedRef = useRef<Undecided | null>(null);
  /** Another one after every reconnect, and none after the end. */
  const connectionRef = useRef<symbol | null>(null);

  const take = (): Undecided | null => {
    const change = undecidedRef.current;
    undecidedRef.current = null;
    return change;
  };

  const isUndecided = state.step === 'undecided';
  useMarkUnsaved(isUndecided);
  if (isUndecided && state.change.ref.sessionId !== sessionId) setState(ended('lost'));

  useEffect(() => {
    connectionRef.current = Symbol('connection');
    return () => {
      connectionRef.current = null;
      const change = undecidedRef.current;
      undecidedRef.current = null;
      if (change) undoQuietly(change);
    };
  }, [sessionId, loginId]);

  const endsAt = isUndecided ? state.change.endsAt : null;
  useEffect(() => {
    if (endsAt === null) return undefined;
    // Compared with the clock every time, because nothing ticks while the computer sleeps.
    const timer = setInterval(() => {
      const secondsLeft = secondsUntil(endsAt, Date.now());
      if (secondsLeft === 0) undecidedRef.current = null;
      setState((current) => {
        if (current.step !== 'undecided' || current.secondsLeft === secondsLeft) return current;
        return secondsLeft === 0 ? ended('expired') : { ...current, secondsLeft };
      });
    }, TICK_MS);
    return () => {
      clearInterval(timer);
    };
  }, [endsAt]);

  const start = async (command: { database: string | null; sql: string }): Promise<ChangeState> => {
    const ref = { sessionId, loginId };
    const connection = connectionRef.current;
    const pending = await request('database:run-change', { ...ref, ...command });
    if (pending === null) return ended('declined');
    const change = { ...pending, ref, endsAt: Date.now() + PENDING_MS };
    if (connection === null || connectionRef.current !== connection) {
      // Closed or connected again while it ran, so nobody can be asked about it any more.
      undoQuietly(change);
      return ended('lost');
    }
    undecidedRef.current = change;
    return { step: 'undecided', change, secondsLeft: PENDING_CHANGE_SECONDS };
  };

  const decide = async (change: Undecided, isKept: boolean): Promise<ChangeState> => {
    try {
      await sendFinish(change, isKept);
    } catch (error) {
      if (error instanceof RequestError && error.code === 'DATABASE_CHANGE_EXPIRED') return ended('expired');
      if (error instanceof RequestError && error.code === 'DATABASE_CHANGE_REFUSED') return { step: 'refused', error };
      return { step: 'unclear', error: toError(error), isKept };
    }
    if (isKept) void refreshRows(queryClient, change.ref.loginId);
    return ended(isKept ? 'kept' : 'undone', change.countsTwice ? null : change.affectedRows);
  };

  return {
    state,
    run: (command) => {
      if (isRunningRef.current || undecidedRef.current) return;
      isRunningRef.current = true;
      setState({ step: 'running' });
      void start(command)
        .catch((error: unknown): ChangeState => ({ step: 'refused', error: toError(error) }))
        .then((next) => {
          isRunningRef.current = false;
          setState(next);
        });
    },
    finish: (isKept) => {
      const change = take();
      if (!change) return;
      if (Date.now() >= change.endsAt) {
        setState(ended('expired'));
        return;
      }
      setState({ step: 'finishing', change, isKept });
      void decide(change, isKept).then(setState);
    },
    clear: () => {
      setState((current) => (['finished', 'refused', 'unclear'].includes(current.step) ? IDLE : current));
    },
  };
}
