import { useState } from 'react';

import type { TableName } from '@shared/database.js';

export type TableViewName = 'data' | 'structure' | 'relations';
type TableTab = { type: 'table'; id: string; title: string; name: TableName; view: TableViewName };
type QueryTab = { type: 'query'; id: string; title: string; initialSql: string; database: string | null };
type PipelineTab = { type: 'pipeline'; id: string; title: string; name: TableName };
type DiagramTab = { type: 'diagram'; id: string; title: string; database: string };
type DatabaseTab = TableTab | QueryTab | PipelineTab | DiagramTab;

type TabState = { tabs: DatabaseTab[]; activeId: string | null; queryCount: number };

type DatabaseTabs = Pick<TabState, 'tabs' | 'activeId'> & {
  /** A table that is already open keeps its view, unless another one is asked for. */
  openTable: (name: TableName, view?: TableViewName) => void;
  setView: (id: string, view: TableViewName) => void;
  /** It stays in this database, whichever one is looked at later. */
  openQuery: (initialSql: string, database: string | null) => void;
  /** A query over the documents of one collection. */
  openPipeline: (name: TableName) => void;
  /** Every table of a database and how they point to each other. */
  openDiagram: (database: string) => void;
  activate: (id: string) => void;
  close: (id: string) => void;
};

function changeView(tabs: DatabaseTab[], id: string, view?: TableViewName): DatabaseTab[] {
  if (!view) return tabs;
  return tabs.map((tab) => (tab.id === id && tab.type === 'table' ? { ...tab, view } : tab));
}

export function useDatabaseTabs(): DatabaseTabs {
  const [state, setState] = useState<TabState>({ tabs: [], activeId: null, queryCount: 0 });

  return {
    tabs: state.tabs,
    activeId: state.activeId,
    openTable: (name, view) => {
      const id = JSON.stringify([name.database, name.table]);
      setState((current) => {
        const isOpen = current.tabs.some((tab) => tab.id === id);
        const tab: TableTab = { type: 'table', id, title: name.table, name, view: view ?? 'data' };
        const tabs = isOpen ? changeView(current.tabs, id, view) : [...current.tabs, tab];
        return { ...current, tabs, activeId: id };
      });
    },
    setView: (id, view) => {
      setState((current) => ({ ...current, tabs: changeView(current.tabs, id, view) }));
    },
    openQuery: (initialSql, database) => {
      setState((current) => {
        const number = current.queryCount + 1;
        const tab: QueryTab = { type: 'query', id: `query-${number}`, title: `Query ${number}`, initialSql, database };
        return { tabs: [...current.tabs, tab], activeId: tab.id, queryCount: number };
      });
    },
    openPipeline: (name) => {
      setState((current) => {
        const number = current.queryCount + 1;
        const tab: PipelineTab = { type: 'pipeline', id: `pipeline-${number}`, title: `Pipeline ${number}`, name };
        return { tabs: [...current.tabs, tab], activeId: tab.id, queryCount: number };
      });
    },
    openDiagram: (database) => {
      const id = `diagram-${database}`;
      setState((current) => {
        const isOpen = current.tabs.some((tab) => tab.id === id);
        const tab: DiagramTab = { type: 'diagram', id, title: `${database} diagram`, database };
        return { ...current, tabs: isOpen ? current.tabs : [...current.tabs, tab], activeId: id };
      });
    },
    activate: (activeId) => {
      setState((current) => ({ ...current, activeId }));
    },
    close: (id) => {
      setState((current) => {
        const tabs = current.tabs.filter((tab) => tab.id !== id);
        return { ...current, tabs, activeId: current.activeId === id ? (tabs.at(-1)?.id ?? null) : current.activeId };
      });
    },
  };
}
