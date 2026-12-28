import { describe, expect, it } from 'vitest';

import { guessRelations } from '@main/database/guess-relations.js';
import type { DatabaseSchema, SchemaRelation, SchemaTable } from '@shared/database.js';
import { CARD_WIDTH, layoutAround, layoutWhole, type Card } from '@renderer/database/relations/diagram-layout.js';

/** A star marks the columns of the primary key. */
function buildTable(name: string, columns: string): SchemaTable {
  return {
    name,
    columns: columns.split(' ').map((column) => ({
      name: column.replace('*', ''),
      type: 'int',
      isPrimary: column.endsWith('*'),
    })),
  };
}

function buildRelation(table: string, column: string, targetTable: string): SchemaRelation {
  return {
    table,
    columns: [column],
    targetTable,
    targetColumns: ['id'],
    isOneToOne: false,
    isGuessed: false,
  };
}

function summarize(relations: readonly SchemaRelation[]): string[] {
  return relations.map(({ table, columns, targetTable }) => `${table}.${columns.join('+')} > ${targetTable}`);
}

function findOverlaps(cards: readonly Card[]): string[] {
  const heightOf = (card: Card): number => 38 + (card.columns.length + (card.hiddenCount > 0 ? 1 : 0)) * 26;
  return cards.flatMap((a, index) =>
    cards.slice(index + 1).flatMap((b) => {
      const isApart =
        a.x + CARD_WIDTH <= b.x || b.x + CARD_WIDTH <= a.x || a.y + heightOf(a) <= b.y || b.y + heightOf(b) <= a.y;
      return isApart ? [] : [`${a.name} / ${b.name}`];
    }),
  );
}

describe('guessRelations', () => {
  it('follows "city_id" to the table of cities, in singular or plural', () => {
    const tables = [
      buildTable('cities', 'id* county_id'),
      buildTable('counties', 'id*'),
      buildTable('user', 'id* city_id'),
      buildTable('orders', 'id* user_id status_id'),
    ];

    expect(summarize(guessRelations(tables, []))).toEqual([
      'cities.county_id > counties',
      'user.city_id > cities',
      'orders.user_id > user',
    ]);
  });

  it('follows the keys of PrestaShop, which carry the name of their table', () => {
    const tables = [
      buildTable('ps_customer', 'id_customer* id_lang'),
      buildTable('ps_lang', 'id_lang*'),
      buildTable('ps_orders', 'id_order* id_customer'),
      buildTable('ps_product_lang', 'id_product* id_lang* name'),
    ];

    expect(summarize(guessRelations(tables, []))).toEqual([
      'ps_customer.id_lang > ps_lang',
      'ps_orders.id_customer > ps_customer',
      'ps_product_lang.id_lang > ps_lang',
    ]);
  });

  it('adds nothing where the database already has a foreign key, or two tables could be meant', () => {
    const tables = [
      buildTable('cities', 'id* county_id'),
      buildTable('counties', 'id*'),
      buildTable('stock', 'id_item*'),
      buildTable('price', 'id_item*'),
      buildTable('product', 'id* id_item'),
    ];

    expect(guessRelations(tables, [buildRelation('cities', 'county_id', 'counties')])).toEqual([]);
  });

  it('does not take a column that any table can have for a reference', () => {
    const tables = [buildTable('schema_migrations', 'name* run_at'), buildTable('users', 'id* name email')];

    expect(guessRelations(tables, [])).toEqual([]);
  });
});

describe('diagram layout', () => {
  const schema: DatabaseSchema = {
    tables: [
      buildTable('cities', 'id* county_id name'),
      buildTable('counties', 'id* name'),
      buildTable('users', 'id* city_id name email'),
      buildTable('logs', 'id*'),
    ],
    relations: [buildRelation('cities', 'county_id', 'counties'), buildRelation('users', 'city_id', 'cities')],
  };

  it('puts a table between those that point to it and those it points to', () => {
    const { cards } = layoutAround(schema, 'cities', 'right');
    const xOf = (name: string): number => cards.find((card) => card.name === name)?.x ?? Number.NaN;

    expect(cards.map(({ name }) => name)).not.toContain('logs');
    expect(xOf('users')).toBeLessThan(xOf('cities'));
    expect(xOf('counties')).toBeGreaterThan(xOf('cities'));
    expect(cards.find(({ name }) => name === 'cities')?.hiddenCount).toBe(0);
    expect(cards.find(({ name }) => name === 'users')).toMatchObject({ hiddenCount: 2 });
  });

  it('can put them above and below it instead', () => {
    const { cards } = layoutAround(schema, 'cities', 'down');
    const yOf = (name: string): number => cards.find((card) => card.name === name)?.y ?? Number.NaN;

    expect(yOf('users')).toBeLessThan(yOf('cities'));
    expect(yOf('counties')).toBeGreaterThan(yOf('cities'));
  });

  it('shows a table without relations alone', () => {
    expect(layoutAround(schema, 'logs', 'right')).toMatchObject({ cards: [{ name: 'logs' }], relations: [] });
  });

  it.each(['right', 'down'] as const)('never puts one card over another in a large database: %s', (direction) => {
    const count = 300;
    const tables = Array.from({ length: count }, (_, index) => buildTable(`t${index}`, 'id* a b c'));
    const relations = tables
      .slice(1, 250)
      .flatMap(({ name }, index) => [
        buildRelation(name, 'a', 't0'),
        buildRelation(name, 'b', `t${Math.floor(index / 5)}`),
      ]);
    const startedAt = performance.now();
    const whole = layoutWhole({ tables, relations }, direction);
    const milliseconds = performance.now() - startedAt;

    expect(whole.cards).toHaveLength(count);
    expect(findOverlaps(whole.cards)).toEqual([]);
    expect(findOverlaps(layoutAround({ tables, relations }, 't0', direction).cards)).toEqual([]);
    expect(milliseconds).toBeLessThan(10_000);
  });
});
