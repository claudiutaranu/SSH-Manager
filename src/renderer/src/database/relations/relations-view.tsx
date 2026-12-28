import { useQuery } from '@tanstack/react-query';
import { ArrowDown, ArrowRight, RefreshCw, Zap } from 'lucide-react';
import { lazy, Suspense, useState, type ReactNode } from 'react';

import { IconButton } from '../../ui/icon-button.js';
import { Switch } from '../../ui/switch.js';
import { useDiagramSettings } from './use-diagram-settings.js';
import { schemaQuery, type DatabaseSource } from '../database-queries.js';
import { ErrorMessage } from '../../ui/error-message.js';

/** Loaded with the first diagram, because most connections never show one. */
const RelationsDiagram = lazy(async () => ({ default: (await import('./relations-diagram.js')).RelationsDiagram }));

type RelationsViewProps = {
  source: DatabaseSource;
  database: string;
  /** Null shows the whole database, without a choice. */
  table: string | null;
  onOpenTable: (table: string) => void;
};

const ICON_SIZE = 15;
const DIRECTIONS = [
  { value: 'right', label: 'From left to right', icon: ArrowRight },
  { value: 'down', label: 'From top to bottom', icon: ArrowDown },
] as const;

const EXTENTS = [
  { value: false, label: 'This table' },
  { value: true, label: 'Whole database' },
] as const;

function countLabel(count: number): string {
  if (count === 0) return 'No relations found';
  return count === 1 ? '1 relation' : `${count} relations`;
}

export function RelationsView({ source, database, table, onOpenTable }: RelationsViewProps): ReactNode {
  const [showsWhole, setShowsWhole] = useState(table === null);
  const { hasPulses, direction, togglePulses, setDirection } = useDiagramSettings();
  const schema = useQuery(schemaQuery(source, database));

  if (schema.error) {
    return <ErrorMessage error={schema.error} className="database-message" />;
  }
  if (!schema.data) return <p className="database-message">Loading…</p>;
  const shown = schema.data.relations.filter(
    (relation) => showsWhole || relation.table === table || relation.targetTable === table,
  );
  const isKnown = schema.data.tables.some((item) => item.name === table);

  return (
    <>
      {isKnown || showsWhole ? (
        <Suspense fallback={<p className="database-message">Loading…</p>}>
          {/* A new layout starts again from its own positions and zoom. */}
          <RelationsDiagram
            key={`${String(showsWhole)}-${direction}-${schema.dataUpdatedAt}`}
            direction={direction}
            schema={schema.data}
            table={table}
            showsWhole={showsWhole}
            onOpenTable={onOpenTable}
          />
        </Suspense>
      ) : (
        <p className="database-message">Views have no relations of their own.</p>
      )}
      <footer>
        {table !== null && <Switch label="Show" options={EXTENTS} value={showsWhole} onChange={setShowsWhole} />}
        <span className="relation-count">{countLabel(shown.length)}</span>
        {shown.some(({ isGuessed }) => isGuessed) && (
          <span className="guessed-legend">
            <i aria-hidden />
            Guessed from names
          </span>
        )}
        <Switch label="Arrange" options={DIRECTIONS} value={direction} onChange={setDirection} showsOnlyIcons />
        <button
          type="button"
          className="pulse-setting"
          title={hasPulses ? 'Stop the lights on the lines' : 'Send lights along the lines'}
          aria-pressed={hasPulses}
          onClick={togglePulses}
        >
          <Zap size={ICON_SIZE} aria-hidden />
          Animate
        </button>
        <span className="hint">
          {showsWhole ? 'Click to highlight, double-click to open' : 'Double-click a table to open it'}
        </span>
        <IconButton icon={RefreshCw} label="Refresh relations" onClick={() => void schema.refetch()} />
      </footer>
    </>
  );
}
