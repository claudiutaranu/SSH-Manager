import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Filter, Plus, RefreshCw, SquareTerminal } from 'lucide-react';
import { useState, type ReactNode } from 'react';

import { DOCUMENTS_PER_PAGE, type DocumentQuery, type TableName } from '@shared/database.js';
import { request } from '../../api/api-client.js';
import { IconButton } from '../../ui/icon-button.js';
import { documentsQuery, type DatabaseSource } from '../database-queries.js';
import { ExportButton } from '../export-button.js';
import { RelationsView } from '../relations/relations-view.js';
import { TableStructureView } from '../table-structure-view.js';
import type { TableViewProps } from '../table-view.js';
import { ViewSwitch } from '../view-switch.js';
import { DocumentDialogs, type DocumentTask } from './document-dialogs.js';
import { DocumentResult } from './document-result.js';
import { LayoutSwitch } from './layout-switch.js';
import { findSortedColumn, writeNextSort } from './sort-text.js';
import { useDocumentLayout } from './use-document-layout.js';
import { ErrorMessage } from '../../ui/error-message.js';

type FindQuery = Extract<DocumentQuery, { type: 'find' }>;
type Search = { query: FindQuery; page: number };
type FilterFormProps = { draft: FindQuery; onChange: (draft: FindQuery) => void; onSubmit: () => void };
type DocumentsProps = {
  source: DatabaseSource;
  name: TableName;
  search: Search;
  onChange: (search: Search) => void;
  /** Null when this login may not change anything. */
  onChooseTask: ((task: DocumentTask) => void) | null;
};

const ICON_SIZE = 14;
const EVERYTHING: FindQuery = { type: 'find', filter: '', sort: '' };

function FilterForm({ draft, onChange, onSubmit }: FilterFormProps): ReactNode {
  return (
    <form
      className="document-filter"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <label>
        Filter
        <input
          value={draft.filter}
          placeholder={'{ status: "new", total: { $gt: 100 } }'}
          spellCheck={false}
          onChange={(event) => {
            onChange({ ...draft, filter: event.target.value });
          }}
        />
      </label>
      <label className="sort">
        Sort
        <input
          value={draft.sort}
          placeholder="{ _id: -1 }"
          spellCheck={false}
          onChange={(event) => {
            onChange({ ...draft, sort: event.target.value });
          }}
        />
      </label>
      <button type="submit" className="primary">
        <Filter size={ICON_SIZE} aria-hidden />
        Find
      </button>
    </form>
  );
}

function Documents({ source, name, search, onChange, onChooseTask }: DocumentsProps): ReactNode {
  const { query, page } = search;
  const documents = useQuery({
    ...documentsQuery(source, { ...name, query, page }),
    placeholderData: keepPreviousData,
  });
  const layout = useDocumentLayout((setting) => setting.layout);
  const [draft, setDraft] = useState(query);
  const sorted = findSortedColumn(query.sort, documents.data?.grid.columns.map(({ name: field }) => field) ?? []);
  const find = (next: FindQuery): void => {
    setDraft(next);
    onChange({ query: next, page: 0 });
    // The same question again asks the server again.
    if (JSON.stringify(next) === JSON.stringify(query) && page === 0) void documents.refetch();
  };
  const renderActions = (index: number): ReactNode => {
    const documentId = documents.data?.ids[index];
    if (documentId === undefined || !onChooseTask) return null;
    return (
      <div className="document-actions">
        {(['edit', 'delete'] as const).map((type) => (
          <button
            key={type}
            type="button"
            disabled={documents.isPlaceholderData}
            onClick={() => {
              onChooseTask({ type, documentId });
            }}
          >
            {type === 'edit' ? 'Edit' : 'Delete'}
          </button>
        ))}
      </div>
    );
  };
  const first = page * DOCUMENTS_PER_PAGE + 1;
  const count = documents.data?.documents.length ?? 0;
  return (
    <>
      <FilterForm
        draft={draft}
        onChange={setDraft}
        onSubmit={() => {
          find(draft);
        }}
      />
      <ErrorMessage error={documents.error} className="database-message" />
      {documents.isPending && <p className="database-message">Loading…</p>}
      {!documents.error && documents.data && (
        <DocumentResult
          page={documents.data}
          isOutdated={documents.isPlaceholderData}
          sort={sorted}
          renderActions={onChooseTask ? renderActions : undefined}
          onSort={(field) => {
            // With the filter as it is written now, so a click never throws away what was just typed.
            find({ ...draft, sort: writeNextSort(sorted, field) });
          }}
        />
      )}
      <footer>
        <span>
          {documents.isPlaceholderData
            ? 'Loading…'
            : count === 0
              ? 'No documents'
              : `Documents ${first}–${first + count - 1}`}
        </span>
        <IconButton
          icon={ChevronLeft}
          label="Previous page"
          disabled={page === 0}
          onClick={() => {
            onChange({ query, page: page - 1 });
          }}
        />
        <IconButton
          icon={ChevronRight}
          label="Next page"
          disabled={documents.data?.isCut !== true || documents.isPlaceholderData}
          onClick={() => {
            onChange({ query, page: page + 1 });
          }}
        />
        <IconButton icon={RefreshCw} label="Refresh" onClick={() => void documents.refetch()} />
        <span className="hint">
          {layout === 'table'
            ? `Double-click a cell to see all of it${onChooseTask ? '. To edit or delete, show documents as JSON' : ''}`
            : 'Values can be copied into the filter as they are'}
        </span>
      </footer>
    </>
  );
}

/** What a table is for the other databases: its documents, what they hold, and what they point to. */
export function CollectionView(props: TableViewProps): ReactNode {
  const { source, name, canChange, view, onChangeView, onOpenRelated, onOpenQuery } = props;
  const { sessionId, loginId } = source;
  const [search, setSearch] = useState<Search>({ query: EVERYTHING, page: 0 });
  const [task, setTask] = useState<DocumentTask | null>(null);

  return (
    <>
      <div className="database-bar">
        <ViewSwitch view={view} dataLabel="Documents" onChange={onChangeView} />
        {view === 'data' && <LayoutSwitch />}
        {view === 'data' && canChange && (
          <button
            type="button"
            onClick={() => {
              setTask({ type: 'new' });
            }}
          >
            <Plus size={ICON_SIZE} aria-hidden />
            New document
          </button>
        )}
        <button type="button" onClick={onOpenQuery}>
          <SquareTerminal size={ICON_SIZE} aria-hidden />
          Write a pipeline
        </button>
        <ExportButton
          format="JSON"
          onExport={() => request('database:export-documents', { sessionId, loginId, ...name, query: search.query })}
        />
      </div>
      {view === 'data' && (
        <Documents
          source={source}
          name={name}
          search={search}
          onChange={setSearch}
          onChooseTask={canChange ? setTask : null}
        />
      )}
      {task && (
        <DocumentDialogs
          task={task}
          source={source}
          name={name}
          onClose={() => {
            setTask(null);
          }}
        />
      )}
      {view === 'structure' && <TableStructureView source={source} name={name} fieldsTitle="Fields" />}
      {view === 'relations' && <RelationsView source={source} {...name} onOpenTable={onOpenRelated} />}
    </>
  );
}
