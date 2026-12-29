import { useQuery } from '@tanstack/react-query';
import { LockKeyhole, Plus, SquareTerminal, Table2, TriangleAlert, Workflow, X } from 'lucide-react';
import { useState, type ReactNode } from 'react';

import type { DatabaseLoginSummary } from '@shared/database.js';
import { toSqlName } from '@shared/sql-names.js';
import { IconButton } from '../ui/icon-button.js';
import { CollectionView } from './documents/collection-view.js';
import { PipelineView } from './documents/pipeline-view.js';
import { overviewQuery, type DatabaseSource } from './database-queries.js';
import { QueryView } from './query-view.js';
import { RelationsView } from './relations/relations-view.js';
import { TableList } from './table-list.js';
import { TableView } from './table-view.js';
import { UnsavedPlaceContext, useUnsavedStore } from './unsaved-changes.js';
import { useDatabaseTabs } from './use-database-tabs.js';
import { ConfirmDialog } from '../ui/confirm-dialog.js';
import { FailedToLoad } from '../ui/failed-to-load.js';

type DatabaseBrowserProps = {
  source: DatabaseSource;
  /** Always there, so a server that cannot be reached does not hide the others. */
  switcher: ReactNode;
  login: DatabaseLoginSummary;
  /** As the tabs call it, so it is clear where a change goes. */
  serverName: string;
  isActive: boolean;
  onEditLogin: () => void;
};

const ICON_SIZE = 14;
const TAB_ICONS = { table: Table2, query: SquareTerminal, pipeline: SquareTerminal, diagram: Workflow } as const;

export function DatabaseBrowser({
  source,
  switcher,
  login,
  serverName,
  isActive,
  onEditLogin,
}: DatabaseBrowserProps): ReactNode {
  const { engine, allowsChanges } = login;
  const [closing, setClosing] = useState<{ id: string; title: string } | null>(null);
  const unsaved = useUnsavedStore((state) => state.places);
  const unsavedIds = new Set(
    unsaved
      .filter(({ tabId, loginId }) => tabId === source.tabId && loginId === source.loginId)
      .map(({ databaseTabId }) => databaseTabId),
  );
  const DataView = engine === 'mongodb' ? CollectionView : TableView;
  const overview = useQuery(overviewQuery(source));
  const [chosenDatabase, setChosenDatabase] = useState<string | null>(null);
  const { tabs, activeId, openTable, setView, openQuery, openPipeline, openDiagram, activate, close } =
    useDatabaseTabs();

  if (!overview.data) {
    return (
      <div className="database-browser">
        <aside className="table-list">{switcher}</aside>
        {overview.error ? (
          <FailedToLoad error={overview.error} onRetry={() => void overview.refetch()}>
            <button type="button" onClick={onEditLogin}>
              Change login
            </button>
          </FailedToLoad>
        ) : (
          <p className="editor-empty">Connecting…</p>
        )}
      </div>
    );
  }

  const database = chosenDatabase ?? overview.data.databases[0] ?? null;
  const active = tabs.find(({ id }) => id === activeId);
  const showDiagram = (): void => {
    if (database !== null) openDiagram(database);
  };

  return (
    <div className="database-browser">
      <TableList
        switcher={switcher}
        source={source}
        login={login}
        overview={overview.data}
        database={database}
        openTable={active?.type === 'table' && active.name.database === database ? active.name.table : null}
        onChooseDatabase={setChosenDatabase}
        onOpenTable={(table) => {
          if (database !== null) openTable({ database, table });
        }}
        isDiagramOpen={active?.type === 'diagram' && active.database === database}
        onOpenDiagram={showDiagram}
        onEditLogin={onEditLogin}
      />
      <div className="database-main">
        <div className="tabs editor-tabs" role="tablist" aria-label="Tables and queries">
          {tabs.map((tab) => {
            const { id, type, title } = tab;
            const Icon = TAB_ICONS[type];
            return (
              <div key={id} className={id === activeId ? 'tab active' : 'tab'}>
                <button
                  type="button"
                  role="tab"
                  title={tab.type === 'table' ? `${tab.name.database}.${tab.name.table}` : title}
                  aria-selected={id === activeId}
                  onClick={() => {
                    activate(id);
                  }}
                >
                  <Icon size={ICON_SIZE} aria-hidden />
                  {title}
                </button>
                <IconButton
                  icon={X}
                  label={`Close ${title}`}
                  onClick={() => {
                    if (unsavedIds.has(id)) setClosing({ id, title });
                    else close(id);
                  }}
                />
              </div>
            );
          })}
          {engine !== 'mongodb' && (
            <IconButton
              icon={Plus}
              label="New query"
              onClick={() => {
                openQuery('', database);
              }}
            />
          )}
          {allowsChanges ? (
            <span className="read-only changeable" title="Turn this off again with “Change login”">
              <TriangleAlert size={ICON_SIZE} aria-hidden />
              {`Changes allowed on ${serverName}`}
            </span>
          ) : (
            <span className="read-only" title="Commands that change data are refused">
              <LockKeyhole size={ICON_SIZE} aria-hidden />
              Read only
            </span>
          )}
        </div>
        {!active && (
          <div className="editor-empty">
            <p>
              {engine === 'mongodb'
                ? 'Choose a collection on the left.'
                : 'Choose a table on the left, or press + to write a query.'}
            </p>
            <button type="button" disabled={database === null} onClick={showDiagram}>
              <Workflow size={ICON_SIZE} aria-hidden />
              See the whole database as a diagram
            </button>
          </div>
        )}
        {/* Every tab stays mounted, so its query, page and result are there when it is shown again. */}
        {tabs.map((tab) => (
          <UnsavedPlaceContext
            key={tab.id}
            value={{ tabId: source.tabId, loginId: source.loginId, databaseTabId: tab.id }}
          >
            <section className="database-tab" hidden={tab.id !== activeId}>
              {tab.type === 'table' && (
                <DataView
                  source={source}
                  name={tab.name}
                  canChange={allowsChanges}
                  view={tab.view}
                  onChangeView={(view) => {
                    setView(tab.id, view);
                  }}
                  onOpenRelated={(table) => {
                    openTable({ database: tab.name.database, table }, 'relations');
                  }}
                  onOpenQuery={() => {
                    if (engine === 'mongodb') openPipeline(tab.name);
                    else openQuery(`SELECT *\nFROM ${toSqlName(engine, tab.name)}\nLIMIT 100;`, tab.name.database);
                  }}
                />
              )}
              {tab.type === 'pipeline' && (
                <PipelineView source={source} name={tab.name} isActive={isActive && tab.id === activeId} />
              )}
              {tab.type === 'diagram' && (
                <RelationsView
                  source={source}
                  database={tab.database}
                  table={null}
                  onOpenTable={(table) => {
                    openTable({ database: tab.database, table }, 'relations');
                  }}
                />
              )}
              {tab.type === 'query' && engine !== 'mongodb' && (
                <QueryView
                  canChange={allowsChanges}
                  source={source}
                  engine={engine}
                  database={tab.database}
                  initialSql={tab.initialSql}
                  isActive={isActive && tab.id === activeId}
                />
              )}
            </section>
          </UnsavedPlaceContext>
        ))}
        {closing && (
          <ConfirmDialog
            title={`Close ${closing.title}?`}
            text="It has changes that are not saved in the database. They will be lost."
            action="Close anyway"
            onConfirm={() => {
              close(closing.id);
              setClosing(null);
            }}
            onClose={() => {
              setClosing(null);
            }}
          />
        )}
      </div>
    </div>
  );
}
