import { graphlib, layout, type GraphLabel } from '@dagrejs/dagre';

import type { DatabaseSchema, SchemaColumn, SchemaRelation, SchemaTable } from '@shared/database.js';

export type Card = {
  name: string;
  columns: SchemaColumn[];
  /** Columns that are left out, because they are not part of any relation. */
  hiddenCount: number;
  x: number;
  y: number;
};
export type Diagram = { cards: Card[]; relations: SchemaRelation[] };
/** Where the lines run: from tables on the left to those on the right, or from the top down. */
export type Direction = 'right' | 'down';
type Size = { width: number; height: number };
/** The library fills in the middle of each card. */
type PlacedNode = Size & { x?: number; y?: number };

/** The style sheet draws the cards with the same sizes. */
export const CARD_WIDTH = 240;
const HEADER_HEIGHT = 38;
const ROW_HEIGHT = 26;
/** Between tables that are joined by a line. */
const LINE_GAP = 130;
/** Between tables next to each other. */
const NEIGHBOR_GAP = 28;
/** Beyond this length the neighbors go on in another row or column. */
const MAX_STACK_LENGTHS: Record<Direction, number> = { right: 900, down: 1600 };
const MAX_COLUMNS_SHOWN = 30;

function sizeOf({ columns, hiddenCount }: Pick<Card, 'columns' | 'hiddenCount'>): Size {
  const rowCount = columns.length + (hiddenCount > 0 ? 1 : 0);
  return { width: CARD_WIDTH, height: HEADER_HEIGHT + rowCount * ROW_HEIGHT };
}

/** Keeps the columns that matter for the lines. All others are only counted, unless they are asked for. */
function toCard({ name, columns }: SchemaTable, relations: readonly SchemaRelation[], showsAll: boolean): Card {
  const linked = new Set(
    relations.flatMap((relation) => [
      ...(relation.table === name ? relation.columns : []),
      ...(relation.targetTable === name ? relation.targetColumns : []),
    ]),
  );
  const shown = columns.filter(
    (column, index) => linked.has(column.name) || column.isPrimary || (showsAll && index < MAX_COLUMNS_SHOWN),
  );
  return { name, columns: shown, hiddenCount: columns.length - shown.length, x: 0, y: 0 };
}

/** Measures a card along the lines, and across them. */
function measure(card: Card, direction: Direction): { along: number; across: number } {
  const { width, height } = sizeOf(card);
  return direction === 'right' ? { along: width, across: height } : { along: height, across: width };
}

function placeAt(card: Card, direction: Direction, { along, across }: { along: number; across: number }): Card {
  return direction === 'right' ? { ...card, x: along, y: across } : { ...card, x: across, y: along };
}

type StackOptions = {
  direction: Direction;
  /** The edge from which the stacks grow away. */
  start: number;
  growsBackwards?: boolean;
  /** Where the middle of every stack is. */
  middle?: number;
};

/** Puts cards next to each other, starting a new stack when one is full. */
function stack(cards: readonly Card[], options: StackOptions): Card[] {
  const { direction, start, growsBackwards = false, middle = 0 } = options;
  const stacks: Card[][] = [[]];
  let length = 0;
  for (const card of cards) {
    const needed = measure(card, direction).across + NEIGHBOR_GAP;
    if (length > 0 && length + needed > MAX_STACK_LENGTHS[direction]) {
      stacks.push([]);
      length = 0;
    }
    stacks.at(-1)?.push(card);
    length += needed;
  }
  let edge = start;
  return stacks.flatMap((group) => {
    const sizes = group.map((card) => measure(card, direction));
    const depth = Math.max(0, ...sizes.map(({ along }) => along));
    let across = middle - sizes.reduce((sum, size) => sum + size.across + NEIGHBOR_GAP, -NEIGHBOR_GAP) / 2;
    const placed = group.map((card) => {
      const { along: ownDepth, across: ownLength } = measure(card, direction);
      // The side that faces the lines is even.
      const along = growsBackwards ? edge - ownDepth : edge;
      const result = placeAt(card, direction, { along, across });
      across += ownLength + NEIGHBOR_GAP;
      return result;
    });
    edge += (depth + LINE_GAP) * (growsBackwards ? -1 : 1);
    return placed;
  });
}

/** One table in the middle. Tables that point to it come before it, those it points to after it. */
export function layoutAround({ tables, relations }: DatabaseSchema, table: string, direction: Direction): Diagram {
  const touching = relations.filter((relation) => relation.table === table || relation.targetTable === table);
  const targets = new Set(touching.map(({ targetTable }) => targetTable));
  const neighbors = new Set(touching.flatMap((relation) => [relation.table, relation.targetTable]));
  neighbors.delete(table);

  const cards = tables
    .filter(({ name }) => name === table || neighbors.has(name))
    .map((item) => toCard(item, touching, item.name === table));
  const center = stack(
    cards.filter(({ name }) => name === table),
    { direction, start: 0 },
  );
  const depth = Math.max(0, ...center.map((card) => measure(card, direction).along));
  const others = cards.filter(({ name }) => name !== table);
  const before = others.filter(({ name }) => !targets.has(name));
  const after = others.filter(({ name }) => targets.has(name));
  return {
    cards: [
      ...center,
      ...stack(before, { direction, start: -LINE_GAP, growsBackwards: true }),
      ...stack(after, { direction, start: depth + LINE_GAP }),
    ],
    relations: touching,
  };
}

/** The whole database, arranged so that lines cross as little as possible. */
export function layoutWhole({ tables, relations }: DatabaseSchema, direction: Direction): Diagram {
  const linkedNames = new Set(relations.flatMap(({ table, targetTable }) => [table, targetTable]));
  const cards = tables.map((table) => toCard(table, relations, false));
  const linked = cards.filter(({ name }) => linkedNames.has(name));
  const alone = cards.filter(({ name }) => !linkedNames.has(name));

  const graph = new graphlib.Graph<GraphLabel, PlacedNode>();
  graph.setGraph({ rankdir: direction === 'right' ? 'LR' : 'TB', nodesep: NEIGHBOR_GAP, ranksep: LINE_GAP });
  graph.setDefaultEdgeLabel(() => ({}));
  for (const card of linked) graph.setNode(card.name, sizeOf(card));
  for (const { table, targetTable } of relations) if (table !== targetTable) graph.setEdge(table, targetTable);
  layout(graph);

  const placed = linked.map((card) => {
    const { width, height } = sizeOf(card);
    const { x, y } = graph.node(card.name);
    return { ...card, x: (x ?? 0) - width / 2, y: (y ?? 0) - height / 2 };
  });
  const ends = placed.map((card) => {
    const { along, across } = measure(card, direction);
    return direction === 'right'
      ? { along: card.x + along, across: card.y + across }
      : { along: card.y + along, across: card.x + across };
  });
  const start = Math.max(-LINE_GAP, ...ends.map(({ along }) => along)) + LINE_GAP;
  const middle = Math.max(0, ...ends.map(({ across }) => across)) / 2;
  return { cards: [...placed, ...stack(alone, { direction, start, middle })], relations: [...relations] };
}
