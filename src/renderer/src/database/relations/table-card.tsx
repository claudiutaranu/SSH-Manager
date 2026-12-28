import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import { KeyRound, Link2, Table2 } from 'lucide-react';
import { memo, type ReactNode } from 'react';

import type { SchemaColumn } from '@shared/database.js';

export type TableCardNode = Node<
  {
    name: string;
    columns: SchemaColumn[];
    hiddenCount: number;
    linkedColumns: ReadonlySet<string>;
    isCurrent: boolean;
  },
  'table'
>;

const ICON_SIZE = 13;
/** Where lines meet the whole card. No column can have such a name, because theirs end in a side. */
export const TOP_HANDLE = 'top';
export const BOTTOM_HANDLE = 'bottom';

function ColumnIcon({ isPrimary, isLinked }: { isPrimary: boolean; isLinked: boolean }): ReactNode {
  if (isPrimary) return <KeyRound size={ICON_SIZE} className="primary-key" aria-label="Primary key" />;
  if (isLinked) return <Link2 size={ICON_SIZE} aria-label="Points to another table" />;
  return <i />;
}

export const TableCard = memo(function TableCard({ data }: NodeProps<TableCardNode>): ReactNode {
  const { name, columns, hiddenCount, linkedColumns, isCurrent } = data;
  return (
    <div className={isCurrent ? 'table-card current' : 'table-card'}>
      <Handle type="source" id={TOP_HANDLE} position={Position.Top} isConnectable={false} />
      <Handle type="source" id={BOTTOM_HANDLE} position={Position.Bottom} isConnectable={false} />
      <h5 title={name}>
        <Table2 size={ICON_SIZE} aria-hidden />
        <span>{name}</span>
      </h5>
      <ul>
        {columns.map((column) => (
          <li key={column.name} title={`${column.name} ${column.type}`}>
            {/* Lines start and end at a column, on the side that faces the other table. */}
            <Handle type="source" id={`${column.name}:left`} position={Position.Left} isConnectable={false} />
            <Handle type="source" id={`${column.name}:right`} position={Position.Right} isConnectable={false} />
            <ColumnIcon isPrimary={column.isPrimary} isLinked={linkedColumns.has(column.name)} />
            <span>{column.name}</span>
            <small>{column.type}</small>
          </li>
        ))}
        {hiddenCount > 0 && <li className="more">{`+ ${hiddenCount} more`}</li>}
      </ul>
    </div>
  );
});
