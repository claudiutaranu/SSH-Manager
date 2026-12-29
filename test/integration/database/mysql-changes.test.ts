import type { RowDataPacket } from 'mysql2/promise';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { RowChange } from '@shared/database-changes.js';
import { CHANGED, code, openWriter, openWriterDirectly, REFUSED, showRow } from '@support/change-writers.js';
import { hasMysql, type MysqlSandbox } from '@support/mysql-fixture.js';
import { mysqlLogin, startMysqlToChange } from '@support/changing-mysql.js';
import { hasSshd } from '@support/ssh-fixtures.js';

const LOGIN = mysqlLogin(33_981);

describe.skipIf(!hasMysql || !hasSshd)('Changing rows of MySQL', () => {
  let mysql: MysqlSandbox;
  beforeAll(async () => {
    mysql = await startMysqlToChange(LOGIN.port);
  }, 90_000);
  afterAll(() => mysql.stop());

  async function rowsOf(sql: string): Promise<RowDataPacket[]> {
    const [rows] = await mysql.admin.query<RowDataPacket[]>(sql);
    return rows;
  }
  async function resetPeople(): Promise<void> {
    await mysql.admin.query(
      `DELETE FROM shop.people; INSERT INTO shop.people VALUES (1, 'Ana', 30, NULL), (2, 'Dan', 40, '')`,
    );
  }
  const table = (name: string): { database: string; table: string } => ({ database: 'shop', table: name });
  const rename = (id: string, from: string, to: string | null): RowChange => ({
    type: 'update',
    key: { id },
    before: { name: from },
    after: { name: to },
  });

  it('goes in the given order, so a deleted key can be used again', async () => {
    await resetPeople();
    const { writer } = await openWriter(LOGIN);

    await writer.saveChanges(table('people'), [
      { type: 'delete', key: { id: '1' }, before: { name: 'Ana' } },
      { type: 'update', key: { id: '2' }, before: { id: '2' }, after: { id: '1' } },
      { type: 'insert', values: { id: '2', name: 'New' } },
    ]);

    expect(await rowsOf('SELECT id, name FROM shop.people ORDER BY id')).toEqual([
      { id: 1, name: 'Dan' },
      { id: 2, name: 'New' },
    ]);
  });

  it('tells what can be edited, and what a deleted row takes with it', async () => {
    const { writer } = await openWriter(LOGIN);

    const kinds = await writer.editableTable(table('kinds'));
    const people = await writer.editableTable(table('people'));

    expect(kinds.obstacle).toBeNull();
    expect(kinds.columns.filter(({ isEditable }) => !isEditable).map(({ name }) => name)).toEqual([
      'raw',
      'bits',
      'g',
      'twice',
    ]);
    expect(people.columns[0]).toEqual({
      name: 'id',
      type: 'int',
      isPrimary: true,
      isNullable: false,
      hasDefault: true,
      isEditable: true,
    });
    expect((await writer.editableTable(table('customers'))).dependents).toEqual([
      { table: 'other.links', effect: 'delete' },
      { table: 'orders', effect: 'delete' },
      { table: 'lines_', effect: 'unlink' },
    ]);
    const obstacles = ['adults', 'keyless', 'old_log', 'watched', 'lowered'].map(
      async (name) => (await writer.editableTable(table(name))).obstacle,
    );
    expect(await Promise.all(obstacles)).toEqual([
      'view',
      'no-primary-key',
      'no-transactions',
      'no-transactions',
      null,
    ]);
    await expect(writer.editableTable(table('missing'))).rejects.toThrow();
  });

  it('saves nothing when a row was changed or deleted meanwhile, and says which one', async () => {
    await resetPeople();
    const { writer } = await openWriter(LOGIN);
    await mysql.admin.query(`UPDATE shop.people SET name = 'Eva' WHERE id = 2`);

    const stale = writer.saveChanges(table('people'), [rename('1', 'Ana', 'Mia'), rename('2', 'Dan', 'Ion')]);

    await expect(stale).rejects.toThrow(CHANGED);
    await expect(stale).rejects.toThrow(
      'The row with id = "2" in people was changed by someone else: name is now "Eva"',
    );
    await expect(
      writer.saveChanges(table('people'), [rename('1', 'Ana', 'Mia'), rename('3', 'x', 'y')]),
    ).rejects.toThrow(/id = "3" in people is not there any more/);
    await expect(
      writer.saveChanges(table('people'), [{ type: 'delete', key: { id: '1' }, before: { name: 'Ana', note: '' } }]),
    ).rejects.toThrow(CHANGED);
    expect(await rowsOf('SELECT name FROM shop.people ORDER BY id')).toEqual([{ name: 'Ana' }, { name: 'Eva' }]);
  });

  it('saves all or nothing when the server refuses one of them', async () => {
    await resetPeople();
    await mysql.admin.query(
      'REPLACE INTO shop.customers VALUES (1); REPLACE INTO shop.orders VALUES (1, 1); REPLACE INTO shop.strict_lines VALUES (1, 1)',
    );
    const { writer } = openWriterDirectly(LOGIN);

    await expect(
      writer.saveChanges(table('people'), [rename('1', 'Ana', 'Mia'), rename('2', 'Dan', 'much too long')]),
    ).rejects.toThrow(/id = "2" in people: The database refused: Data too long/);
    await expect(
      writer.saveChanges(table('orders'), [{ type: 'delete', key: { id: '1' }, before: {} }]),
    ).rejects.toThrow(REFUSED);
    await expect(
      writer.saveChanges(table('customers'), [{ type: 'delete', key: { id: '1' }, before: {} }]),
    ).rejects.toThrow(REFUSED);

    expect(await rowsOf('SELECT name FROM shop.people ORDER BY id')).toEqual([{ name: 'Ana' }, { name: 'Dan' }]);
    expect(await rowsOf('SELECT id FROM shop.orders')).toHaveLength(1);
  });

  it('changes a key, takes defaults, and accepts a value that stays the same', async () => {
    await resetPeople();
    const { writer } = await openWriter(LOGIN);

    await writer.saveChanges(table('people'), [
      { type: 'update', key: { id: '1' }, before: { id: '1', name: 'Ana' }, after: { id: '77', name: 'Ana' } },
      rename('2', 'Dan', 'Dan'),
      { type: 'insert', values: {} },
      { type: 'insert', values: { id: null, name: '' } },
    ]);

    expect(await rowsOf('SELECT name, age FROM shop.people ORDER BY id')).toEqual([
      { name: 'Dan', age: 40 },
      { name: 'Ana', age: 30 },
      { name: null, age: 18 },
      { name: '', age: 18 },
    ]);
    await expect(
      writer.saveChanges(table('people'), [{ type: 'insert', values: { id: '0', name: 'zero' } }]),
    ).rejects.toThrow(REFUSED);
    await expect(writer.saveChanges(table('codes'), [{ type: 'insert', values: { n: '1' } }])).rejects.toThrow(REFUSED);
    expect(await rowsOf('SELECT id FROM shop.people')).toHaveLength(4);
  });

  it('refuses requests that do not name a row and its present values', async () => {
    await resetPeople();
    const { writer } = await openWriter(LOGIN);
    const requests: [string, RowChange][] = [
      ['people', { type: 'update', key: {}, before: { name: 'Ana' }, after: { name: 'x' } }],
      ['people', { type: 'delete', key: { name: 'Ana' }, before: {} }],
      ['people', { type: 'delete', key: { id: null }, before: {} }],
      ['people', { type: 'update', key: { id: '1' }, before: {}, after: { name: 'x' } }],
      ['people', { type: 'update', key: { id: '1' }, before: { name: 'Ana' }, after: {} }],
      ['pairs', { type: 'delete', key: { a: '1' }, before: {} }],
      ['adults', { type: 'delete', key: { id: '1' }, before: {} }],
      ['keyless', { type: 'insert', values: { id: '1', u: '1' } }],
      ['old_log', { type: 'insert', values: { id: '1' } }],
      ['watched', { type: 'insert', values: { id: '1' } }],
    ];

    for (const [name, change] of requests) {
      await expect(writer.saveChanges(table(name), [change]), JSON.stringify(change)).rejects.toThrow(REFUSED);
    }
    expect(await rowsOf('SELECT id FROM shop.people')).toHaveLength(2);
  });

  it('deletes a row with a long text, but does not write its shortened form back', async () => {
    const sandbox = await openWriter(LOGIN);
    const { writer } = sandbox;
    await mysql.admin.query(`REPLACE INTO shop.people VALUES (900, 'Long', 20, REPEAT('x', 30000))`);
    const before = await showRow(sandbox, 'shop', 'SELECT * FROM people WHERE id = 900');
    expect(before.note).toContain('characters');

    await expect(
      writer.saveChanges(table('people'), [{ type: 'update', key: { id: '900' }, before, after: { note: 'cut' } }]),
    ).rejects.toThrow(/too long/);
    await writer.saveChanges(table('people'), [{ type: 'delete', key: { id: '900' }, before }]);

    expect(await rowsOf('SELECT id FROM shop.people WHERE id = 900')).toEqual([]);
  });

  it.each([
    { command: 'FOR UPDATE', error: 'DATABASE_CLOSED' },
    { command: 'RELEASE SAVEPOINT', error: 'DATABASE_CLOSED' },
    { command: 'COMMIT', error: 'DATABASE_CHANGE_UNKNOWN' },
  ])('saves nothing when the connection is lost at $command, and says what is known', async ({ command, error }) => {
    await resetPeople();
    const { writer, cutAt } = openWriterDirectly(LOGIN);
    cutAt(command);

    await expect(
      writer.saveChanges(table('people'), [rename('1', 'Ana', 'Mia'), rename('2', 'Dan', 'Ion')]),
    ).rejects.toThrow(code(error));

    expect(await rowsOf('SELECT name FROM shop.people ORDER BY id')).toEqual([{ name: 'Ana' }, { name: 'Dan' }]);
  });

  it('gives up on a locked row, and leaves no lock of its own', async () => {
    await resetPeople();
    const { writer } = await openWriter(LOGIN);
    await mysql.admin.query('START TRANSACTION; SELECT * FROM shop.people WHERE id = 2 FOR UPDATE');

    const blocked = writer.saveChanges(table('people'), [rename('1', 'Ana', 'Mia'), rename('2', 'Dan', 'Ion')]);

    await expect(blocked).rejects.toThrow(/Someone else is changing the same rows/);
    await mysql.admin.query('ROLLBACK; SET SESSION innodb_lock_wait_timeout = 1');
    await mysql.admin.query(`UPDATE shop.people SET name = 'free' WHERE id = 1`);
    expect(await rowsOf('SELECT name FROM shop.people ORDER BY id')).toEqual([{ name: 'free' }, { name: 'Dan' }]);
  });
});
