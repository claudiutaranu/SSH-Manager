import type { ReactNode } from 'react';

import { ErrorMessage } from '../../ui/error-message.js';
import { describeLocks, describeOutcome, describePending, formatCountdown } from './change-texts.js';
import type { ChangeState, PendingChangeControls } from './use-pending-change.js';

/** What a screen reader says once. The countdown is not in here, or it would be said every second. */
function describe(state: ChangeState): ReactNode {
  if (state.step === 'finished') return describeOutcome(state.outcome, state.affectedRows);
  if (state.step !== 'undecided' && state.step !== 'finishing') return null;
  return (
    <>
      <strong>{describePending(state.change)}</strong>
      <p>{describeLocks(state.change.affectedRows)}</p>
    </>
  );
}

/** Asks whether a change stays. The focus never moves here by itself, so nobody keeps one by accident. */
export function PendingChangeBar({ state, finish }: Pick<PendingChangeControls, 'state' | 'finish'>): ReactNode {
  const isFinishing = state.step === 'finishing';
  const isOpen = state.step === 'undecided' || isFinishing;
  const isEmpty = state.step === 'idle' || state.step === 'running';

  return (
    <div className={isOpen ? 'pending-change open' : 'pending-change'} hidden={isEmpty}>
      <div role="status">{describe(state)}</div>
      {state.step === 'undecided' && (
        <span role="timer" aria-live="off">{`Undone in ${formatCountdown(state.secondsLeft)}`}</span>
      )}
      {isOpen && (
        <div className="pending-change-actions">
          <button
            type="button"
            disabled={isFinishing}
            onClick={() => {
              finish(false);
            }}
          >
            {isFinishing && !state.isKept ? 'Undoing…' : 'Undo'}
          </button>
          <button
            type="button"
            className="primary"
            disabled={isFinishing}
            onClick={() => {
              finish(true);
            }}
          >
            {isFinishing && state.isKept ? 'Keeping…' : 'Keep'}
          </button>
        </div>
      )}
      {state.step === 'refused' && <ErrorMessage error={state.error} />}
      {state.step === 'unclear' && (
        <ErrorMessage error={state.error}>
          {state.isKept
            ? ' It is not known whether the change was saved. Look at the data before you run it again.'
            : ' It is not known whether the change was undone. Look at the data to see if it is still there.'}
        </ErrorMessage>
      )}
    </div>
  );
}
