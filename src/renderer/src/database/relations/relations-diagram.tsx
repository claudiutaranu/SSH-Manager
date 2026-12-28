import {
  Background,
  ConnectionMode,
  Controls,
  MiniMap,
  ReactFlow,
  useNodesState,
  type EdgeTypes,
  type NodeTypes,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { useMemo, useState, type ReactNode } from 'react';

import type { DatabaseSchema, SchemaRelation } from '@shared/database.js';
import { layoutAround, layoutWhole, type Card, type Diagram, type Direction } from './diagram-layout.js';
import { RelationLine, type RelationEdge } from './relation-line.js';
import { useDiagramSettings } from './use-diagram-settings.js';
import { BOTTOM_HANDLE, TableCard, TOP_HANDLE, type TableCardNode } from './table-card.js';

type RelationsDiagramProps = {
  schema: DatabaseSchema;
  /** The table that is highlighted at first. Null for a diagram that belongs to no table. */
  table: string | null;
  showsWhole: boolean;
  direction: Direction;
  onOpenTable: (table: string) => void;
};

const NODE_TYPES: NodeTypes = { table: TableCard };
const EDGE_TYPES: EdgeTypes = { relation: RelationLine };
const MIN_ZOOM = 0.05;
const MAX_ZOOM = 2;
const FIT_VIEW = { padding: '8%', maxZoom: 1 } as const;

function toNodes({ cards, relations }: Diagram, table: string | null): TableCardNode[] {
  return cards.map(({ name, columns, hiddenCount, x, y }) => ({
    id: name,
    type: 'table',
    position: { x, y },
    data: {
      name,
      columns,
      hiddenCount,
      linkedColumns: new Set(relations.filter((relation) => relation.table === name).flatMap((item) => item.columns)),
      isCurrent: name === table,
    },
  }));
}

type EdgeOptions = {
  positions: ReadonlyMap<string, Card>;
  direction: Direction;
  selected: string | null;
  hasPulses: boolean;
};

/** Names the points of both cards where the line starts and ends. */
function chooseHandles(
  { table, columns, targetTable, targetColumns }: SchemaRelation,
  { positions, direction }: EdgeOptions,
): Pick<RelationEdge, 'sourceHandle' | 'targetHandle'> {
  const [source, target] = [positions.get(table), positions.get(targetTable)];
  const [column = '', targetColumn = ''] = [columns[0], targetColumns[0]];
  if (table === targetTable) return { sourceHandle: `${column}:right`, targetHandle: `${targetColumn}:right` };
  if (direction === 'down') {
    const isAbove = (source?.y ?? 0) < (target?.y ?? 0);
    return isAbove
      ? { sourceHandle: BOTTOM_HANDLE, targetHandle: TOP_HANDLE }
      : { sourceHandle: TOP_HANDLE, targetHandle: BOTTOM_HANDLE };
  }
  const isBefore = (source?.x ?? 0) < (target?.x ?? 0);
  return isBefore
    ? { sourceHandle: `${column}:right`, targetHandle: `${targetColumn}:left` }
    : { sourceHandle: `${column}:left`, targetHandle: `${targetColumn}:right` };
}

function toEdge(relation: SchemaRelation, options: EdgeOptions): Omit<RelationEdge, 'id'> {
  const { table, targetTable, isGuessed, isOneToOne } = relation;
  const { selected, hasPulses } = options;
  const isSelected = table === selected || targetTable === selected;
  return {
    type: 'relation',
    // Only on highlighted lines: hundreds of moving lights would say nothing, and slow the app down.
    data: { isOneToOne, isWithinTable: table === targetTable, hasPulse: hasPulses && isSelected },
    source: table,
    target: targetTable,
    ...chooseHandles(relation, options),
    className: `relation${isGuessed ? ' guessed' : ''}${isSelected ? ' selected' : ''}`,
    zIndex: isSelected ? 1 : 0,
  };
}

export function RelationsDiagram({
  schema,
  table,
  showsWhole,
  direction,
  onOpenTable,
}: RelationsDiagramProps): ReactNode {
  const diagram = useMemo(
    () => (showsWhole || table === null ? layoutWhole(schema, direction) : layoutAround(schema, table, direction)),
    [schema, table, showsWhole, direction],
  );
  // Only the start: from here on the library moves the cards. Without the memo they were built again with every move.
  const initialNodes = useMemo(() => toNodes(diagram, table), [diagram, table]);
  const [nodes, , onNodesChange] = useNodesState(initialNodes);
  const [selected, setSelected] = useState(table);
  const hasPulses = useDiagramSettings((settings) => settings.hasPulses);
  const edges = useMemo(() => {
    const positions = new Map(diagram.cards.map((card) => [card.name, card]));
    return diagram.relations.map((relation, index) => ({
      ...toEdge(relation, { positions, direction, selected, hasPulses }),
      // By position, because a database can hold the same foreign key twice.
      id: String(index),
    }));
  }, [diagram, direction, selected, hasPulses]);

  return (
    <div className="relations-diagram">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        onNodesChange={onNodesChange}
        nodeTypes={NODE_TYPES}
        edgeTypes={EDGE_TYPES}
        forceColorMode="dark"
        connectionMode={ConnectionMode.Loose}
        nodesConnectable={false}
        edgesFocusable={false}
        // It listens on the whole page, also behind another tab, and would take the space bar from every editor.
        panActivationKeyCode={null}
        selectionKeyCode={null}
        multiSelectionKeyCode={null}
        zoomActivationKeyCode={null}
        deleteKeyCode={null}
        zoomOnDoubleClick={false}
        onlyRenderVisibleElements
        minZoom={MIN_ZOOM}
        maxZoom={MAX_ZOOM}
        fitView
        fitViewOptions={FIT_VIEW}
        onNodeClick={(_event, { id }) => {
          setSelected(id);
        }}
        onNodeDoubleClick={(_event, { id }) => {
          onOpenTable(id);
        }}
        onPaneClick={() => {
          setSelected(table);
        }}
      >
        <Background />
        <Controls showInteractive={false} />
        {showsWhole && <MiniMap pannable zoomable />}
      </ReactFlow>
    </div>
  );
}
