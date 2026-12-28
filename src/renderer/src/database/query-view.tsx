import type { ReactNode } from 'react';

import type { DatabaseRef, SqlEngine } from '@shared/database.js';
import { request } from '../api/api-client.js';
import { QueryWorkspace } from './query-workspace.js';
import { ResultGrid } from './result-grid.js';

const LANGUAGES: Record<SqlEngine, string> = { mysql: 'mysql', postgresql: 'pgsql' };

type QueryViewProps = {
  source: DatabaseRef;
  engine: SqlEngine;
  database: string | null;
  initialSql: string;
  isActive: boolean;
};

export function QueryView({ source, engine, database, initialSql, isActive }: QueryViewProps): ReactNode {
  const { sessionId, loginId } = source;
  return (
    <QueryWorkspace
      language={LANGUAGES[engine]}
      initialText={initialSql}
      isActive={isActive}
      onRun={(sql) => request('database:query', { sessionId, loginId, database, sql })}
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
    />
  );
}
