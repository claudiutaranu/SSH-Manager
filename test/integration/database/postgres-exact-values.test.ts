import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { RowChange, RowValues } from '@shared/database-changes.js';
import { CHANGED, openWriter, openWriterDirectly, REFUSED, showRow } from '@support/change-writers.js';
import { postgresLogin, startPostgresToChange } from '@support/changing-postgres.js';
import { hasPostgres, type PostgresSandbox } from '@support/postgres-fixture.js';
import { hasSshd } from '@support/ssh-fixtures.js';

const LOGIN = postgresLogin(33_983);

describe.skipIf(!hasPostgres || !hasSshd)('The exact values of PostgreSQL', () => {
  let postgres: PostgresSandbox;
  let admin: pg.Client;
  beforeAll(async () => {
    ({ postgres, admin } = await startPostgresToChange(LOGIN.port));
  }, 90_000);
  afterAll(async () => {
    await admin.end();
    await postgres.stop();
  });

  const rowsOf = async (sql: string): Promise<unknown[]> => (await admin.query<pg.QueryResultRow>(sql)).rows;
  const table = (name: string): { database: string; table: string } => ({ database: 'shop', table: name });

  it('keeps the exact text of every type, there and back', async () => {
    const sandbox = await openWriter(LOGIN);
    const { writer } = sandbox;
    const values = {
      id: '9223372036854775807',
      small: '-7',
      num: '12345678901234567890.01234567890',
      price: '1.50',
      exact: '-0.10',
      f: '3.1415927',
      d: '0.1',
      ok: 't',
      day: '2026-02-28',
      t: '10:00:00.5',
      tz: '2026-10-25 03:30:00+02',
      ts: '2026-12-28 23:59:59',
      span: '1 year 2 days 03:00:00',
      u: 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11',
      js: '{"b":  1, "a": 12345678901234567890123}',
      jb: '{"a": 12345678901234567890123, "ț": [null]}',
      m: 'ok',
      ints: '{1,NULL,3}',
      names: '{"a b","q\\"x",NULL}',
      prices: '{1.50,2.00}',
      moods: '{sad,ok}',
      p: '(1,"x y")',
      ip: '10.0.0.0/8',
      r: '[1,5)',
      x: '<a>ț</a>',
      c: 'ab   ',
      vc: 'ab ',
      txt: "Țară 🚜 \\ ' \" \\' \n ` ? $1 $$ -- /*",
    };
    const fixed = { raw: null, dig: null, bits: null, counter: '1' };

    await writer.saveChanges(table('kinds'), [{ type: 'insert', values }]);
    const first = await showRow(sandbox, 'shop', 'SELECT * FROM kinds');
    expect(first).toEqual({ ...values, ...fixed, twice: '-14' });

    const { id, ...others } = values;
    const nothing = Object.fromEntries(Object.keys(others).map((name) => [name, null]));
    await writer.saveChanges(table('kinds'), [{ type: 'update', key: { id }, before: first, after: nothing }]);
    const empty = await showRow(sandbox, 'shop', 'SELECT * FROM kinds');
    expect(empty).toEqual({ ...nothing, ...fixed, id, twice: null });

    await writer.saveChanges(table('kinds'), [
      { type: 'update', key: { id }, before: empty, after: { ...others, txt: '' } },
    ]);
    await writer.saveChanges(table('kinds'), [{ type: 'delete', key: { id }, before: { ...first, txt: '' } }]);
    expect(await rowsOf('SELECT * FROM kinds')).toEqual([]);
  });

  it('accepts another way to write the same value', async () => {
    const sandbox = await openWriter(LOGIN);
    const values = {
      id: '1',
      price: '1.5',
      exact: '1e1',
      prices: '{1.5}',
      ok: 'true',
      tz: '2026-01-01 10:00+05',
      day: '2026-1-5',
      jb: '{"b":1,"a":2}',
      c: 'ab',
      f: '0.10',
    };

    await sandbox.writer.saveChanges(table('kinds'), [{ type: 'insert', values }]);

    expect(await showRow(sandbox, 'shop', 'SELECT * FROM kinds')).toMatchObject({
      price: '1.50',
      exact: '10.00',
      prices: '{1.50}',
      ok: 't',
      tz: '2026-01-01 07:00:00+02',
      day: '2026-01-05',
      jb: '{"a": 2, "b": 1}',
      f: '0.1',
    });
    await admin.query('DELETE FROM kinds');
  });

  it.each([
    ['small', '70000'],
    ['small', '1.5'],
    ['small', ''],
    ['price', '1.555'],
    ['price', '-1'],
    ['exact', '1.555'],
    ['prices', '{1.555}'],
    ['day', '2026-02-30'],
    ['ts', '2026-01-01 10:00:00.6'],
    ['t', '10:00:00.12345'],
    ['m', 'glad'],
    ['js', '{'],
    ['jb', '{a}'],
    ['u', '1'],
    ['ints', '1,2'],
    ['c', 'abcdef'],
    ['vc', 'abcdef'],
    ['vc', 'abcde  '],
    ['txt', 'a\0b'],
    ['txt', '\ud800'],
    ['raw', '0x00'],
    ['dig', '0x00'],
    ['bits', '101'],
    ['twice', '1'],
    ['counter', '1'],
    ['nope', '1'],
  ])('never stores something else than what was typed: %s = %j', async (column, value) => {
    const { writer } = openWriterDirectly(LOGIN);

    await expect(
      writer.saveChanges(table('kinds'), [{ type: 'insert', values: { id: '5', [column]: value } }]),
    ).rejects.toThrow(REFUSED);

    expect(await rowsOf('SELECT * FROM kinds')).toEqual([]);
  });

  it('compares the whole row before it is deleted, with bytes and what the server worked out', async () => {
    const sandbox = await openWriter(LOGIN);
    const { writer } = sandbox;
    await admin.query(`INSERT INTO kinds (id, small, raw, dig, bits) VALUES (1, 4, '\\x00ff', '\\x01', '101');
      INSERT INTO byte_keys VALUES ('\\x00ab', 1), ('\\xab', 1)`);
    const before = await showRow(sandbox, 'shop', 'SELECT * FROM kinds WHERE id = 1');
    expect(before).toMatchObject({ raw: '0x00ff', dig: '0x01', bits: '101', twice: '8' });
    const remove = (seen: RowValues): RowChange[] => [{ type: 'delete', key: { id: '1' }, before: seen }];

    for (const stale of [
      { raw: '0x00fe' },
      { dig: '0x02' },
      { bits: '100' },
      { twice: '9' },
      { raw: null },
      { txt: '' },
    ]) {
      await expect(writer.saveChanges(table('kinds'), remove({ ...before, ...stale }))).rejects.toThrow(CHANGED);
    }
    await writer.saveChanges(table('kinds'), remove(before));
    await writer.saveChanges(table('byte_keys'), [
      { type: 'delete', key: { id: '0x00ab' }, before: { id: '0x00ab', n: '1' } },
    ]);
    await expect(
      writer.saveChanges(table('byte_keys'), [{ type: 'delete', key: { id: '\\xab' }, before: {} }]),
    ).rejects.toThrow(REFUSED);

    expect(await rowsOf('SELECT id FROM kinds')).toEqual([]);
    expect(await rowsOf(`SELECT encode(id, 'hex') AS id FROM byte_keys`)).toEqual([{ id: 'ab' }]);
  });

  it('finds the one row that is meant', async () => {
    await admin.query(`INSERT INTO kinds (id, small) VALUES (9007199254740992, 1), (9007199254740993, 1);
      INSERT INTO codes VALUES ('ABC', 1);
      INSERT INTO pairs VALUES (1.50, '2026-10-25 03:30:00+03', 'ok', 1), (1.50, '2026-10-25 03:30:00+02', 'ok', 1);
      INSERT INTO parent VALUES (1, 1); INSERT INTO child VALUES (1, 1)`);
    const { writer } = await openWriter(LOGIN);
    const set = (key: RowValues, name = 'n'): RowChange[] => [
      { type: 'update', key, before: { [name]: '1' }, after: { [name]: '2' } },
    ];

    await writer.saveChanges(table('kinds'), set({ id: '9007199254740993' }, 'small'));
    await writer.saveChanges(table('pairs'), set({ a: '1.50', b: '2026-10-25 03:30:00+02', c: 'ok' }));
    await expect(writer.saveChanges(table('codes'), set({ code: 'abc' }))).rejects.toThrow(/is now called "ABC"/);
    await expect(writer.saveChanges(table('parent'), set({ id: '1' }))).rejects.toThrow(/more than once/);
    await expect(writer.saveChanges(table('codes'), set({ code: "x' OR true --" }))).rejects.toThrow(CHANGED);
    await expect(writer.saveChanges(table('parent'), set({ id: '1 OR true' }))).rejects.toThrow(REFUSED);

    expect(await rowsOf('SELECT id FROM kinds WHERE small = 2')).toEqual([{ id: '9007199254740993' }]);
    expect(await rowsOf(`SELECT (b AT TIME ZONE 'UTC')::text AS b FROM pairs WHERE n = 2`)).toEqual([
      { b: '2026-10-25 01:30:00' },
    ]);
    await admin.query('DELETE FROM kinds');
  });

  it('takes odd names and values as what they are', async () => {
    const { writer } = await openWriter(LOGIN);
    const name = table(`"o.d'd"."ta""b;le"`);
    const evil = "x'); DROP TABLE people; -- \\";

    await writer.saveChanges(name, [{ type: 'insert', values: { 'k; --': '1', 'va"l$1ue': evil } }]);
    const preview = await writer.previewChanges(name, [
      { type: 'update', key: { 'k; --': '1' }, before: { 'va"l$1ue': evil }, after: { 'va"l$1ue': evil } },
      { type: 'insert', values: {} },
    ]);
    const bytes = await writer.previewChanges(table('byte_keys'), [
      { type: 'delete', key: { id: '0x00ab' }, before: {} },
    ]);

    expect(await rowsOf(`SELECT "va""l$1ue" AS value FROM "o.d'd"."ta""b;le"`)).toEqual([{ value: evil }]);
    expect(preview).toEqual([
      `UPDATE "o.d'd"."ta""b;le" SET "va""l$1ue" = 'x''); DROP TABLE people; -- \\' WHERE "k; --" = 1;`,
      `INSERT INTO "o.d'd"."ta""b;le" DEFAULT VALUES;`,
    ]);
    expect(bytes).toEqual([`DELETE FROM "public"."byte_keys" WHERE "id" = '\\x00ab';`]);
    const bad: RowChange = { type: 'insert', values: { 'k; --") VALUES (1); --': '1' } };
    await expect(writer.saveChanges(name, [bad])).rejects.toThrow(REFUSED);
  });
});
