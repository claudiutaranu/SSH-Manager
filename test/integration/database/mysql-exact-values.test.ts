import type { RowDataPacket } from 'mysql2/promise';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { RowChange, RowValues } from '@shared/database-changes.js';
import { CHANGED, openWriter, openWriterDirectly, REFUSED, showRow } from '@support/change-writers.js';
import { hasMysql, type MysqlSandbox } from '@support/mysql-fixture.js';
import { mysqlLogin, startMysqlToChange } from '@support/changing-mysql.js';
import { hasSshd } from '@support/ssh-fixtures.js';

const LOGIN = mysqlLogin(33_980);

describe.skipIf(!hasMysql || !hasSshd)('The exact values of MySQL', () => {
  let mysql: MysqlSandbox;
  beforeAll(async () => {
    mysql = await startMysqlToChange(LOGIN.port);
  }, 90_000);
  afterAll(() => mysql.stop());

  async function rowsOf(sql: string): Promise<RowDataPacket[]> {
    const [rows] = await mysql.admin.query<RowDataPacket[]>(sql);
    return rows;
  }
  const table = (name: string): { database: string; table: string } => ({ database: 'shop', table: name });

  it('compares the whole row before it is deleted, with bytes and what the server worked out', async () => {
    const sandbox = await openWriter(LOGIN);
    const { writer } = sandbox;
    await mysql.admin.query(
      `INSERT INTO shop.kinds (id, tiny, raw, bits, g) VALUES (1, 4, UNHEX('00ff'), b'101', POINT(1, 2));
      REPLACE INTO shop.byte_keys VALUES (UNHEX('000000000000000000000000000000ab'), 1)`,
    );
    const before = await showRow(sandbox, 'shop', 'SELECT * FROM kinds WHERE id = 1');
    expect(before).toMatchObject({ raw: '0x00ff', bits: '0x05', twice: '8' });
    const remove = (seen: RowValues): RowChange[] => [{ type: 'delete', key: { id: '1' }, before: seen }];

    for (const stale of [{ raw: '0x00fe' }, { bits: '0x04' }, { twice: '9' }, { g: '0x00' }, { raw: null }]) {
      await expect(writer.saveChanges(table('kinds'), remove({ ...before, ...stale }))).rejects.toThrow(CHANGED);
    }
    await writer.saveChanges(table('kinds'), remove(before));

    const id = '0x000000000000000000000000000000ab';
    const keyless = (key: string): RowChange[] => [{ type: 'delete', key: { id: key }, before: { id: key, n: '1' } }];
    await expect(writer.saveChanges(table('byte_keys'), keyless('0xab'))).rejects.toThrow(CHANGED);
    await expect(writer.saveChanges(table('byte_keys'), keyless(`${id}… (40 bytes)`))).rejects.toThrow(REFUSED);
    await writer.saveChanges(table('byte_keys'), keyless(id));
    expect(
      await rowsOf(`SELECT id FROM shop.kinds UNION ALL SELECT 1 FROM shop.byte_keys WHERE RIGHT(HEX(id), 2) = 'AB'`),
    ).toEqual([]);
  });

  it('keeps the exact text of every type, there and back', async () => {
    const sandbox = await openWriter(LOGIN);
    const { writer } = sandbox;
    const values = {
      id: '18446744073709551615',
      tiny: '-7',
      price: '12345678901234567890.0123456789',
      f: '3.14159',
      d: '0.1',
      day: '2026-02-28',
      t: '-101:02:03.456',
      dt: '2026-12-28 23:59:59.123456',
      ts: '2026-07-01 12:00:00',
      y: '2026',
      js: '{"a": 12345678901234567, "ț": [null, "\\\\"]}',
      e: 'b',
      s: 'x,z',
      c: 'ab',
      txt: "Țară 🚜 \\ ' \" \\' \n\0 ` ? $1 -- /*!",
      latin: 'café',
    };

    await writer.saveChanges(table('kinds'), [{ type: 'insert', values }]);
    const first = await showRow(sandbox, 'shop', 'SELECT * FROM kinds');
    expect(first).toEqual({ ...values, raw: null, bits: null, g: null, twice: '-14' });

    const { id, ...others } = values;
    const nothing = Object.fromEntries(Object.keys(others).map((name) => [name, null]));
    await writer.saveChanges(table('kinds'), [{ type: 'update', key: { id }, before: first, after: nothing }]);
    const empty = await showRow(sandbox, 'shop', 'SELECT * FROM kinds');
    expect(empty).toEqual({ ...nothing, id, raw: null, bits: null, g: null, twice: null });

    await writer.saveChanges(table('kinds'), [
      { type: 'update', key: { id }, before: empty, after: { ...others, txt: '' } },
    ]);
    await writer.saveChanges(table('kinds'), [
      { type: 'update', key: { id }, before: { ...others, txt: '' }, after: { txt: 'new' } },
    ]);
    await writer.saveChanges(table('kinds'), [{ type: 'delete', key: { id }, before: { ...others, txt: 'new' } }]);
    expect(await rowsOf('SELECT * FROM shop.kinds')).toEqual([]);
  });

  it.each([
    ['tiny', '1000'],
    ['tiny', '1.5'],
    ['tiny', 'x'],
    ['tiny', ''],
    ['price', '1.12345678901'],
    ['price', '1e3x'],
    ['day', '2026-02-30'],
    ['day', '2026-02-03 10:00:00'],
    ['dt', '20260203'],
    ['dt', '2026-02-03 10:00:00+05:00'],
    ['ts', '2026-03-29 03:30:00'],
    ['y', '26'],
    ['js', '{'],
    ['js', '[1e400]'],
    ['js', '12345678901234567890123'],
    ['e', '2'],
    ['e', 'd'],
    ['e', ''],
    ['s', 'w'],
    ['c', 'abcdef'],
    ['c', 'ab '],
    ['latin', 'ț'],
    ['txt', '\ud800'],
    ['raw', '0x00'],
    ['twice', '1'],
    ['nope', '1'],
  ])('never stores something else than what was typed: %s = %j', async (column, value) => {
    const { writer } = openWriterDirectly(LOGIN);

    await expect(
      writer.saveChanges(table('kinds'), [{ type: 'insert', values: { id: '5', [column]: value } }]),
    ).rejects.toThrow(REFUSED);

    expect(await rowsOf('SELECT * FROM shop.kinds')).toEqual([]);
  });

  it('refuses when a trigger would store something else', async () => {
    await mysql.admin.query(`REPLACE INTO shop.lowered VALUES (1, 'a')`);
    const { writer } = openWriterDirectly(LOGIN);
    const change = (mail: string): RowChange => ({
      type: 'update',
      key: { id: '1' },
      before: { mail: 'a' },
      after: { mail },
    });

    await expect(writer.saveChanges(table('lowered'), [change('A@B')])).rejects.toThrow(
      /would store "a@b" instead of "A@B"/,
    );
    await writer.saveChanges(table('lowered'), [change('a@b')]);

    expect(await rowsOf('SELECT mail FROM shop.lowered')).toEqual([{ mail: 'a@b' }]);
  });

  it('finds the one row that is meant: huge numbers, letters, decimals, dates and bytes', async () => {
    await mysql.admin.query(`
      INSERT INTO shop.kinds (id, tiny) VALUES (9007199254740992, 1), (9007199254740993, 1), (9007199254740994, 1);
      INSERT INTO shop.codes VALUES ('ABC', 1); INSERT INTO shop.exact_codes VALUES ('ABC', 1), ('abc', 1), ('1', 1), ('01', 1);
      INSERT INTO shop.pairs VALUES (900719925474099.31, '2026-01-01', 1), (900719925474099.32, '2026-01-01', 1);
      INSERT INTO shop.byte_keys VALUES (UNHEX('00112233445566778899aabbccddee27'), 1), (UNHEX('00112233445566778899aabbccddee28'), 1)`);
    const { writer } = await openWriter(LOGIN);
    const set = (key: RowValues, name = 'n'): RowChange[] => [
      { type: 'update', key, before: { [name]: '1' }, after: { [name]: '2' } },
    ];

    await writer.saveChanges(table('kinds'), set({ id: '9007199254740993' }, 'tiny'));
    await writer.saveChanges(table('exact_codes'), set({ code: 'abc' }));
    await writer.saveChanges(table('exact_codes'), set({ code: '1' }));
    await writer.saveChanges(table('pairs'), set({ a: '900719925474099.32', b: '2026-01-01 00:00:00' }));
    await writer.saveChanges(table('byte_keys'), set({ id: '0x00112233445566778899aabbccddee27' }));
    await expect(writer.saveChanges(table('codes'), set({ code: 'abc' }))).rejects.toThrow(/is now called "ABC"/);
    await expect(writer.saveChanges(table('codes'), set({ code: 'ABC ' }))).rejects.toThrow(CHANGED);
    await expect(writer.saveChanges(table('float_keys'), set({ id: '1' }))).rejects.toThrow(REFUSED);
    await expect(writer.saveChanges(table('people'), set({ id: '1 OR 1=1' }, 'age'))).rejects.toThrow(REFUSED);

    expect(await rowsOf('SELECT CAST(id AS CHAR) AS id FROM shop.kinds WHERE tiny = 2')).toEqual([
      { id: '9007199254740993' },
    ]);
    expect(await rowsOf('SELECT code FROM shop.exact_codes WHERE n = 2 ORDER BY code')).toEqual([
      { code: '1' },
      { code: 'abc' },
    ]);
    expect(await rowsOf('SELECT CAST(a AS CHAR) AS a FROM shop.pairs WHERE n = 2')).toEqual([
      { a: '900719925474099.32' },
    ]);
    expect(await rowsOf('SELECT RIGHT(HEX(id), 2) AS id FROM shop.byte_keys WHERE n = 2')).toEqual([{ id: '27' }]);
    await writer.saveChanges(table('codes'), [
      { type: 'update', key: { code: 'ABC' }, before: { code: 'ABC' }, after: { code: 'abc' } },
    ]);
    expect(await rowsOf('SELECT code FROM shop.codes')).toEqual([{ code: 'abc' }]);
    await mysql.admin.query('DELETE FROM shop.kinds');
  });

  it('refuses a time that happens twice when the clocks are turned back', async () => {
    await mysql.admin.query(`SET time_zone = '+00:00'; INSERT INTO shop.moments VALUES
      ('2026-10-25 00:30:00', 1), ('2026-10-25 01:30:00', 1), ('2026-10-24 00:30:00', 1); SET time_zone = 'Europe/Bucharest'`);
    const { writer } = openWriterDirectly(LOGIN);
    const set = (at: string): RowChange[] => [{ type: 'update', key: { at }, before: { n: '1' }, after: { n: '2' } }];

    await expect(writer.saveChanges(table('moments'), set('2026-10-25 03:30:00'))).rejects.toThrow(REFUSED);
    await writer.saveChanges(table('moments'), set('2026-10-24 03:30:00'));

    expect(await rowsOf('SELECT COUNT(*) AS count FROM shop.moments WHERE n = 2')).toEqual([{ count: 1 }]);
  });

  it('takes odd names and values as what they are', async () => {
    const { writer } = await openWriter(LOGIN);
    const name = table('odd ` "na\'me');
    const evil = "x'); DROP TABLE shop.people; -- \\";

    await writer.saveChanges(name, [{ type: 'insert', values: { 'k; --': '1', 'va`l?ue': evil } }]);
    const preview = await writer.previewChanges(name, [
      { type: 'update', key: { 'k; --': '1' }, before: { 'va`l?ue': evil }, after: { 'va`l?ue': evil } },
      { type: 'insert', values: {} },
      { type: 'delete', key: { 'k; --': '1' }, before: {} },
    ]);

    expect(await rowsOf('SELECT `va``l?ue` AS value FROM shop.`odd `` "na\'me`')).toEqual([{ value: evil }]);
    expect(preview).toEqual([
      "UPDATE `shop`.`odd `` \"na'me` SET `va``l?ue` = 'x''); DROP TABLE shop.people; -- \\\\' WHERE `k; --` = 1;",
      'INSERT INTO `shop`.`odd `` "na\'me` () VALUES ();',
      'DELETE FROM `shop`.`odd `` "na\'me` WHERE `k; --` = 1;',
    ]);
    const bad: RowChange = { type: 'insert', values: { 'k; --`) VALUES (1); --': '1' } };
    await expect(writer.saveChanges(name, [bad])).rejects.toThrow(REFUSED);
    await expect(writer.previewChanges(name, [bad])).rejects.toThrow(REFUSED);
  });
});
