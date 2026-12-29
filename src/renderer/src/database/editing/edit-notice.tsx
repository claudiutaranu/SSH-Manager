import type { UseQueryResult } from '@tanstack/react-query';
import type { ReactNode } from 'react';

import type { EditableTable, EditObstacle } from '@shared/database-changes.js';
import { ErrorMessage } from '../../ui/error-message.js';

const REASONS: Record<EditObstacle, string> = {
  view: 'Rows of a view cannot be changed here',
  'no-primary-key': 'Rows cannot be changed here, because this table has no primary key',
  'no-transactions': 'Rows cannot be changed here, because this kind of table cannot undo a change that fails halfway',
};

/** What a double click does, or why it does not change anything. */
export function EditNotice({ table: { data, error } }: { table: UseQueryResult<EditableTable> }): ReactNode {
  if (data) {
    return (
      <span className="hint">
        {data.obstacle === null ? 'Double-click a cell, or press Enter, to change it' : REASONS[data.obstacle]}
      </span>
    );
  }
  if (!error) return <span className="hint">Double-click a cell to see all of it</span>;
  return (
    <div className="hint">
      <ErrorMessage error={error}> Rows cannot be changed until “Refresh” works.</ErrorMessage>
    </div>
  );
}
