import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest';

import type { RowChange } from '@shared/database-changes.js';
import { CHANGED, code, EXPIRED, openWriter, openWriterDirectly, REFUSED } from '@support/change-writers.js';
import { postgresLogin, startPostgresToChange } from '@support/changing-postgres.js';
import { hasPostgres, type PostgresSandbox } from '@support/postgres-fixture.js';
import { hasSshd } from '@support/ssh-fixtures.js';

const LOGIN = postgresLogin(33_984);

describe.skipIf(!hasPostgres || !hasSshd)('Changing PostgreSQL', () => {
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
  async function resetPeople(): Promise<void> {
    await admin.query(`DELETE FROM people; INSERT INTO people VALUES (1, 'Ana', 30, NULL), (2, 'Dan', 40, '')`);
  }
  const table = (name: string): { database: string; table: string } => ({ database: 'shop', table: name });
  const rename = (id: string, from: string, to: string): RowChange => ({
    type: 'update',
    key: { id },
    before: { name: from },
    after: { name: to },
  });
  const query = (sql: string): { database: string; sql: string } => ({ database: 'shop', sql });
  const names = async (): Promise<unknown[]> =>
    (await admin.query<{ name: string }>('SELECT name FROM people ORDER BY id')).rows.map(({ name }) => name);

  it('tells what can be edited, and what a deleted row takes with it', async () => {
    const { writer } = await openWriter(LOGIN);

    const { columns } = await writer.editableTable(table('kinds'));
    const people = await writer.editableTable(table('people'));

    expect(columns.filter(({ isEditable }) => !isEditable).map(({ name }) => name)).toEqual([
      'raw',
      'dig',
      'bits',
      'twice',
      'counter',
    ]);
    expect(
      people.columns.map(({ name, isPrimary, isNullable, hasDefault }) => [name, isPrimary, isNullable, hasDefault]),
    ).toEqual([
      ['id', true, false, true],
      ['name', false, true, true],
      ['age', false, false, true],
      ['note', false, true, true],
    ]);
    expect((await writer.editableTable(table('sales.customers'))).dependents).toEqual([
      { table: 'orders', effect: 'delete' },
      { table: 'lines', effect: 'unlink' },
    ]);
    const obstacles = ['adults', 'counted', 'keyless', 'people'].map(
      async (name) => (await writer.editableTable(table(name))).obstacle,
    );
    expect(await Promise.all(obstacles)).toEqual(['view', 'view', 'no-primary-key', null]);
    await expect(writer.editableTable(table('missing'))).rejects.toThrow();
  });

  it('goes in the given order, changes keys and takes defaults', async () => {
    await resetPeople();
    const { writer } = await openWriter(LOGIN);

    await writer.saveChanges(table('people'), [
      { type: 'delete', key: { id: '1' }, before: { name: 'Ana', note: null } },
      { type: 'update', key: { id: '2' }, before: { id: '2', name: 'Dan' }, after: { id: '1', name: 'Dan' } },
      { type: 'insert', values: { id: '2', name: '' } },
    ]);
    await writer.saveChanges(table('uuids'), [{ type: 'insert', values: {} }]);

    expect(await rowsOf('SELECT id, name, age FROM people ORDER BY id')).toEqual([
      { id: 1, name: 'Dan', age: 40 },
      { id: 2, name: '', age: 18 },
    ]);
    expect(await rowsOf('SELECT n FROM uuids')).toEqual([{ n: null }]);
  });

  it('saves all or nothing', async () => {
    await resetPeople();
    await admin.query(`INSERT INTO sales.customers VALUES (1); INSERT INTO orders VALUES (1, 1); INSERT INTO later VALUES (1, 1);
      INSERT INTO lowered VALUES (1, 'a')`);
    const { writer } = await openWriter(LOGIN);
    await admin.query(`UPDATE people SET name = 'Eva' WHERE id = 2`);

    await expect(
      writer.saveChanges(table('people'), [rename('1', 'Ana', 'Mia'), rename('2', 'Dan', 'Ion')]),
    ).rejects.toThrow('The row with id = "2" in people was changed by someone else: name is now "Eva"');
    await expect(
      writer.saveChanges(table('people'), [rename('1', 'Ana', 'Mia'), rename('3', 'x', 'y')]),
    ).rejects.toThrow(CHANGED);
    await expect(
      writer.saveChanges(table('people'), [rename('1', 'Ana', 'Mia'), rename('2', 'Eva', 'much too long')]),
    ).rejects.toThrow(REFUSED);
    // This foreign key is checked only at the very end.
    await expect(
      writer.saveChanges(table('orders'), [{ type: 'delete', key: { id: '1' }, before: {} }]),
    ).rejects.toThrow(REFUSED);
    await expect(
      writer.saveChanges(table('lowered'), [
        { type: 'update', key: { id: '1' }, before: { mail: 'a' }, after: { mail: 'A@B' } },
      ]),
    ).rejects.toThrow(/would store "a@b"/);

    expect(await names()).toEqual(['Ana', 'Eva']);
    expect(await rowsOf('SELECT id FROM orders')).toHaveLength(1);
    expect(await rowsOf('SELECT mail FROM lowered')).toEqual([{ mail: 'a' }]);
  });

  it.each([
    { command: 'FOR UPDATE', error: 'DATABASE_CLOSED' },
    { command: 'COMMIT', error: 'DATABASE_CHANGE_UNKNOWN' },
  ])('saves nothing when the connection is lost at $command, and says what is known', async ({ command, error }) => {
    await resetPeople();
    const { writer, cutAt } = openWriterDirectly(LOGIN);
    cutAt(command);

    await expect(
      writer.saveChanges(table('people'), [rename('1', 'Ana', 'Mia'), rename('2', 'Dan', 'Ion')]),
    ).rejects.toThrow(code(error));

    expect(await rowsOf('SELECT name FROM people ORDER BY id')).toEqual([{ name: 'Ana' }, { name: 'Dan' }]);
  });

  it('gives up on a locked row, and leaves no lock of its own', async () => {
    await resetPeople();
    const { writer } = await openWriter(LOGIN);
    await admin.query('BEGIN; SELECT * FROM people WHERE id = 2 FOR UPDATE');

    const blocked = writer.saveChanges(table('people'), [rename('1', 'Ana', 'Mia'), rename('2', 'Dan', 'Ion')]);

    await expect(blocked).rejects.toThrow(/Someone else is changing the same rows/);
    await admin.query('ROLLBACK');
    await admin.query(`SET lock_timeout = 1000; UPDATE people SET name = 'free' WHERE id = 1`);
    expect(await names()).toEqual(['free', 'Dan']);
  });

  describe('running one change', () => {
    it('keeps it or undoes it, one at a time', async () => {
      await resetPeople();
      const { writer } = await openWriter(LOGIN);

      const first = await writer.runChange(query("UPDATE people SET name = 'x'; -- all"));
      expect(first.affectedRows).toBe(2);
      expect(await names()).toEqual(['Ana', 'Dan']);
      await expect(writer.runChange(query('DELETE FROM people WHERE id = 1'))).rejects.toThrow(/still waiting/);
      await writer.finishChange(first.changeId, false);
      expect(await names()).toEqual(['Ana', 'Dan']);

      const second = await writer.runChange(query("UPDATE people SET name = 'x' WHERE id = 1 RETURNING *"));
      await writer.finishChange(second.changeId, true);
      expect(await names()).toEqual(['x', 'Dan']);
      await expect(writer.finishChange(second.changeId, true)).rejects.toThrow(EXPIRED);
    });

    it('refuses everything else, and what only fails at the end is not kept', async () => {
      await resetPeople();
      await admin.query(`INSERT INTO orders (id) VALUES (50); INSERT INTO later VALUES (50, 50)`);
      const { writer } = await openWriter(LOGIN);

      for (const sql of [
        'TRUNCATE people',
        'DELETE FROM people; COMMIT',
        "COPY people TO PROGRAM 'cat'",
        'WITH x AS (DELETE FROM people) DELETE FROM orders',
      ]) {
        await expect(writer.runChange(query(sql)), sql).rejects.toThrow(REFUSED);
      }
      const { changeId } = await writer.runChange(query('DELETE FROM orders WHERE id = 50'));
      await expect(writer.finishChange(changeId, true)).rejects.toThrow(REFUSED);

      expect(await rowsOf('SELECT id FROM orders WHERE id = 50')).toHaveLength(1);
      expect(await names()).toEqual(['Ana', 'Dan']);
    });

    it('is undone when its time is over, by the timer or by the clock', async () => {
      await resetPeople();
      const brief = openWriterDirectly(LOGIN, { statementMilliseconds: 5000, pendingMilliseconds: 200 });
      const first = await brief.writer.runChange(query("UPDATE people SET name = 'x'"));
      await admin.query('UPDATE people SET age = 50');
      await expect(brief.writer.finishChange(first.changeId, true)).rejects.toThrow(EXPIRED);

      const { writer } = openWriterDirectly(LOGIN);
      const second = await writer.runChange(query("UPDATE people SET name = 'x'"));
      const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 61_000);
      onTestFinished(() => {
        clock.mockRestore();
      });
      await expect(writer.finishChange(second.changeId, true)).rejects.toThrow(EXPIRED);
      await admin.query('UPDATE people SET age = 51');

      expect(await names()).toEqual(['Ana', 'Dan']);
    });

    it('is stopped on the server when it takes too long', async () => {
      await resetPeople();
      const { writer } = openWriterDirectly(LOGIN, { statementMilliseconds: 500, pendingMilliseconds: 5000 });

      await expect(writer.runChange(query('UPDATE people SET age = 1 FROM pg_sleep(20)'))).rejects.toThrow(
        /took too long/,
      );
      await writer.dispose();

      expect(
        await rowsOf(`SELECT pid FROM pg_stat_activity WHERE state = 'active' AND pid <> pg_backend_pid()`),
      ).toEqual([]);
    });

    it('vanishes from the server together with the app', async () => {
      await resetPeople();
      const { writer, streams } = openWriterDirectly(LOGIN);
      const { changeId } = await writer.runChange(query("UPDATE people SET name = 'x'"));

      for (const stream of streams) stream.destroy();
      await admin.query('UPDATE people SET age = 50');

      await expect(writer.finishChange(changeId, true)).rejects.toThrow(EXPIRED);
      expect(await names()).toEqual(['Ana', 'Dan']);
    });

    it('says that the outcome is unknown when the connection is lost at COMMIT', async () => {
      await resetPeople();
      const { writer, cutAt } = openWriterDirectly(LOGIN);
      const { changeId } = await writer.runChange(query("UPDATE people SET name = 'x'"));

      cutAt('COMMIT');

      await expect(writer.finishChange(changeId, true)).rejects.toThrow(code('DATABASE_CHANGE_UNKNOWN'));
      expect(await names()).toEqual(['Ana', 'Dan']);
    });
  });
});
