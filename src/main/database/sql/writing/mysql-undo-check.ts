import type { DatabaseCell, TableName } from '@shared/database.js';
import type { ReadRows } from './ask-server.js';
import { toHexLiteral } from './mysql-session.js';
import { refuse } from './sql-tokens.js';

const WORD = /[\w$\u0080-\uffff]+/g;
const PLAIN_NAME = /^[\w$\u0080-\uffff]+$/;

/** Something with a text of its own, which runs or is read when its name is used. */
type Body = { schema: string; name: string; text: string };

/** Everything that a command may touch. More than it does is fine, less is not. */
class Mentions {
  private readonly words = new Set<string>();
  private texts = '';

  add(text: string): void {
    const lower = text.toLowerCase();
    for (const [word] of lower.matchAll(WORD)) this.words.add(word);
    this.texts += `\n${lower}`;
  }

  has(name: string): boolean {
    const lower = name.toLowerCase();
    if (PLAIN_NAME.test(name)) return this.words.has(lower);
    return [lower, lower.replaceAll('`', '``'), lower.replaceAll('"', '""')].some((text) => this.texts.includes(text));
  }
}

function listOf(names: readonly string[]): string {
  return names.map(toHexLiteral).join(', ');
}

function toBodies(rows: readonly DatabaseCell[][]): Body[] {
  return rows.map(([schema, name, text]) => ({ schema: schema ?? '', name: name ?? '', text: text ?? '' }));
}

async function readBodies(readRows: ReadRows, schemas: readonly string[]): Promise<Body[]> {
  const inSchemas = `IN (${listOf(schemas)})`;
  const [triggers, views, routines] = [
    await readRows(`SELECT EVENT_OBJECT_SCHEMA, EVENT_OBJECT_TABLE, ACTION_STATEMENT
      FROM information_schema.TRIGGERS WHERE EVENT_OBJECT_SCHEMA ${inSchemas}`),
    await readRows(`SELECT TABLE_SCHEMA, TABLE_NAME, VIEW_DEFINITION
      FROM information_schema.VIEWS WHERE TABLE_SCHEMA ${inSchemas}`),
    await readRows(`SELECT ROUTINE_SCHEMA, ROUTINE_NAME, ROUTINE_DEFINITION
      FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA ${inSchemas}`),
  ];
  return toBodies([...triggers, ...views, ...routines]);
}

/** Tables of engines such as MyISAM keep what was written to them, whatever happens to the transaction. */
async function readKeepingTables(readRows: ReadRows, schemas: readonly string[]): Promise<TableName[]> {
  const rows = await readRows(`
    SELECT t.TABLE_SCHEMA, t.TABLE_NAME FROM information_schema.TABLES t
    LEFT JOIN information_schema.ENGINES e ON e.ENGINE = t.ENGINE
    WHERE t.TABLE_SCHEMA IN (${listOf(schemas)}) AND t.ENGINE IS NOT NULL AND COALESCE(e.TRANSACTIONS, 'NO') <> 'YES'
      AND t.TABLE_TYPE NOT LIKE '%VIEW%'`);
  return rows.map(([database, table]) => ({ database: database ?? '', table: table ?? '' }));
}

/** Follows the triggers, views and routines that the text leads to. Null when all of it can be undone. */
async function findKeepingTable(
  readRows: ReadRows,
  database: string | null,
  mentions: Mentions,
): Promise<TableName | null> {
  const all = (await readRows('SELECT SCHEMA_NAME FROM information_schema.SCHEMATA')).map(([name]) => name ?? '');
  const followed = new Set<Body>();
  const bodies = new Map<string, Body[]>();
  for (;;) {
    const schemas = all.filter((name) => name === database || mentions.has(name));
    if (schemas.length === 0) return null;
    const unread = schemas.filter((name) => !bodies.has(name));
    const found = unread.length === 0 ? [] : await readBodies(readRows, unread);
    for (const name of unread) {
      bodies.set(
        name,
        found.filter(({ schema }) => schema.toLowerCase() === name.toLowerCase()),
      );
    }
    const next = [...bodies.values()].flat().filter((body) => !followed.has(body) && mentions.has(body.name));
    for (const body of next) {
      if (body.text === '') {
        refuse(`This login may not see what ${body.name} does, so it is not certain that the change can be undone.`);
      }
      followed.add(body);
      mentions.add(body.text);
    }
    if (next.length > 0) continue;
    return (await readKeepingTables(readRows, schemas)).find(({ table }) => mentions.has(table)) ?? null;
  }
}

export async function assertTablesCanUndo(readRows: ReadRows, database: string | null, sql: string): Promise<void> {
  const mentions = new Mentions();
  mentions.add(sql);
  const keeping = await findKeepingTable(readRows, database, mentions);
  if (keeping) {
    refuse(`The table ${keeping.database}.${keeping.table} is mentioned, and its changes cannot be undone.`);
  }
}

/** A trigger may write to another table, such as a log, which would keep what was undone here. */
export async function hasKeepingTrigger(readRows: ReadRows, { database, table }: TableName): Promise<boolean> {
  const triggers = toBodies(
    await readRows(`SELECT EVENT_OBJECT_SCHEMA, EVENT_OBJECT_TABLE, ACTION_STATEMENT
      FROM information_schema.TRIGGERS WHERE EVENT_OBJECT_SCHEMA = ${toHexLiteral(database)}`),
  ).filter(({ name }) => name === table);
  if (triggers.length === 0) return false;
  const mentions = new Mentions();
  for (const { text } of triggers) mentions.add(text);
  return (await findKeepingTable(readRows, database, mentions)) !== null;
}
