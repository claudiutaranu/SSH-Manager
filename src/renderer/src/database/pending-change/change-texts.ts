import type { PendingChange } from '@shared/database-changes.js';

/** How a change ended, as far as it is known for sure. */
export type ChangeOutcome = 'kept' | 'undone' | 'expired' | 'lost' | 'declined';

type CountedChange = Pick<PendingChange, 'affectedRows' | 'countsTwice'>;

const SECONDS_PER_MINUTE = 60;
const MILLISECONDS_PER_SECOND = 1000;

function countRows(count: number): string {
  return `${count.toLocaleString('en-GB')} ${count === 1 ? 'row' : 'rows'}`;
}

export function describePending({ affectedRows, countsTwice }: CountedChange): string {
  const note = countsTwice && affectedRows > 1 ? ' (MySQL counts a replaced row twice)' : '';
  return affectedRows === 0
    ? 'No rows were changed, but the command still waits for your answer'
    : `${countRows(affectedRows)} changed${note}, not saved yet`;
}

export function describeLocks(affectedRows: number): string {
  const who =
    affectedRows === 0
      ? 'Others may have to wait for this table until you decide.'
      : 'These rows are locked for everyone else until you decide.';
  return `${who} You can run the next command after that.`;
}

export function describeOutcome(outcome: ChangeOutcome, affectedRows: number | null): string {
  switch (outcome) {
    case 'kept':
      if (affectedRows === null) return 'Saved';
      return affectedRows === 0 ? 'Kept, but no rows were changed' : `${countRows(affectedRows)} saved`;
    case 'undone':
      return 'Undone';
    case 'expired':
      return 'Undone, because nobody kept it in time';
    case 'lost':
      return 'Undone, because the connection was lost';
    case 'declined':
      return 'Nothing was changed';
  }
}

/** Never below zero. A part of a second counts as a whole one, so zero means that the time is over. */
export function secondsUntil(endsAt: number, now: number): number {
  return Math.max(0, Math.ceil((endsAt - now) / MILLISECONDS_PER_SECOND));
}

export function formatCountdown(seconds: number): string {
  const rest = String(seconds % SECONDS_PER_MINUTE).padStart(2, '0');
  return `${Math.floor(seconds / SECONDS_PER_MINUTE)}:${rest}`;
}
