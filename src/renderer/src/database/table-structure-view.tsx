import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';

import type { TableName } from '@shared/database.js';
import { structureQuery, type DatabaseSource } from './database-queries.js';
import { ResultGrid } from './result-grid.js';
import { ErrorMessage } from '../ui/error-message.js';

type TableStructureViewProps = { source: DatabaseSource; name: TableName; fieldsTitle?: string };

export function TableStructureView({ source, name, fieldsTitle = 'Columns' }: TableStructureViewProps): ReactNode {
  const structure = useQuery(structureQuery(source, name));
  if (structure.error) {
    return <ErrorMessage error={structure.error} className="database-message" />;
  }
  if (!structure.data) return <p className="database-message">Loading…</p>;
  return (
    <div className="table-structure">
      <h4>{fieldsTitle}</h4>
      <ResultGrid label={fieldsTitle} result={structure.data.columns} />
      <h4>Indexes</h4>
      <ResultGrid label="Indexes" result={structure.data.indexes} />
    </div>
  );
}
