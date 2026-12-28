import { useQuery } from '@tanstack/react-query';
import { Database, Eye, RefreshCw, Search, Settings2, Table2, Workflow } from 'lucide-react';
import { useState, type ReactNode } from 'react';

import type { DatabaseEngine, DatabaseLoginSummary, DatabaseOverview } from '@shared/database.js';
import { IconButton } from '../ui/icon-button.js';
import { PRODUCTS } from './login-names.js';
import { tablesQuery, type DatabaseSource } from './database-queries.js';
import { ErrorMessage } from '../ui/error-message.js';

type TableListProps = {
  switcher: ReactNode;
  source: DatabaseSource;
  login: DatabaseLoginSummary;
  overview: DatabaseOverview;
  database: string | null;
  /** The table on the screen, when it belongs to the chosen database. */
  openTable: string | null;
  onChooseDatabase: (database: string) => void;
  onOpenTable: (table: string) => void;
  isDiagramOpen: boolean;
  onOpenDiagram: () => void;
  onEditLogin: () => void;
};

const ICON_SIZE = 15;
/** "8.4.3-0ubuntu1" and "10.11.14-MariaDB-1" both start with the part that matters. */
const VERSION_NUMBER = /^\d+(?:\.\d+)*/;

function describeServer(engine: DatabaseEngine, version: string): string {
  const product = version.includes('MariaDB') ? 'MariaDB' : PRODUCTS[engine];
  return `${product} ${VERSION_NUMBER.exec(version)?.[0] ?? ''}`;
}

export function TableList(props: TableListProps): ReactNode {
  const { source, login, overview, database, openTable, onChooseDatabase, onOpenTable, onEditLogin } = props;
  const { switcher, isDiagramOpen, onOpenDiagram } = props;
  const noun = login.engine === 'mongodb' ? 'collection' : 'table';
  const [search, setSearch] = useState('');
  const tables = useQuery({ ...tablesQuery(source, database ?? ''), enabled: database !== null });
  const found = (tables.data ?? []).filter(({ name }) => name.toLowerCase().includes(search.trim().toLowerCase()));

  return (
    <aside className="table-list">
      {switcher}
      <div className="control with-icon">
        <Database size={ICON_SIZE} aria-hidden />
        <select
          aria-label="Database"
          value={database ?? ''}
          onChange={(event) => {
            onChooseDatabase(event.target.value);
          }}
        >
          {overview.databases.length === 0 && <option value="">No databases</option>}
          {overview.databases.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
      </div>
      <div className="control with-icon">
        <Search size={ICON_SIZE} aria-hidden />
        <input
          aria-label={`Find a ${noun}`}
          placeholder={`Find a ${noun}`}
          value={search}
          spellCheck={false}
          onChange={(event) => {
            setSearch(event.target.value);
          }}
        />
      </div>
      <button
        type="button"
        className="open-diagram"
        aria-current={isDiagramOpen}
        disabled={database === null}
        onClick={onOpenDiagram}
      >
        <Workflow size={ICON_SIZE} aria-hidden />
        Database diagram
      </button>
      <ul>
        {found.map(({ name, isView, rowCount }) => (
          <li key={name}>
            <button
              type="button"
              aria-current={name === openTable}
              title={name}
              onClick={() => {
                onOpenTable(name);
              }}
            >
              {isView ? <Eye size={ICON_SIZE} aria-hidden /> : <Table2 size={ICON_SIZE} aria-hidden />}
              <span>{name}</span>
              <small title="The server's own estimate">
                {isView ? 'view' : rowCount === null ? '' : `~${rowCount.toLocaleString('en-GB')}`}
              </small>
            </button>
          </li>
        ))}
      </ul>
      <ErrorMessage error={tables.error} />
      {tables.data && found.length === 0 && (
        <p className="empty">{search === '' ? `No ${noun}s.` : 'Nothing matches.'}</p>
      )}
      <footer>
        <p>
          <strong>{describeServer(login.engine, overview.version)}</strong>
          <span>{`${login.username === '' ? 'no login' : login.username}, through SSH`}</span>
        </p>
        <IconButton icon={RefreshCw} label={`Refresh ${noun}s`} onClick={() => void tables.refetch()} />
        <IconButton icon={Settings2} label="Change login" onClick={onEditLogin} />
      </footer>
    </aside>
  );
}
