import type { ReactNode } from 'react';

import type { DatabaseRef, SqlEngine } from '@shared/database.js';
import { request } from '../api/api-client.js';
import { isChange } from './pending-change/is-change.js';
import { PendingChangeBar } from './pending-change/pending-change-bar.js';
import { usePendingChange } from './pending-change/use-pending-change.js';
import { QueryWorkspace } from './query-workspace.js';
import { ResultGrid } from './result-grid.js';

const LANGUAGES: Record<SqlEngine, string> = { mysql: 'mysql', postgresql: 'pgsql' };

type QueryViewProps = {
  source: DatabaseRef;
  engine: SqlEngine;
  database: string | null;
  initialSql: string;
  isActive: boolean;
  /** Whether this login may change anything. */
  canChange: boolean;
};

export function QueryView(props: QueryViewProps): ReactNode {
  const { source, engine, database, initialSql, isActive, canChange } = props;
  const { sessionId, loginId } = source;
  const { state, run, finish, clear } = usePendingChange(source);
  const isWaiting = state.step === 'undecided' || state.step === 'finishing';
  const changing = {
    accepts: (sql: string) => isChange(sql, engine),
    run: (sql: string) => {
      run({ database, sql });
    },
    isRunning: state.step === 'running',
    obstacle: isWaiting ? 'Choose “Keep” or “Undo” for the last change first' : null,
    notice: <PendingChangeBar state={state} finish={finish} />,
  };
  return (
    <QueryWorkspace
      language={LANGUAGES[engine]}
      initialText={initialSql}
      isActive={isActive}
      onRun={(sql) => {
        clear();
        return request('database:query', { sessionId, loginId, database, sql });
      }}
      exportFormat="CSV"
      onExport={(sql) => request('database:export-query', { sessionId, loginId, database, sql })}
      renderStatus={(result) => (
        <>
          {database !== null && <span>{`in ${database}`}</span>}
          {result && (
            <span className="hint" role="status">
              {`${result.isCut ? `First ${result.rows.length}` : result.rows.length} rows in ${result.milliseconds} ms`}
            </span>
          )}
        </>
      )}
      renderResult={(result) => <ResultGrid label="Result" result={result} />}
      {...(canChange && { changing })}
    />
  );
}
