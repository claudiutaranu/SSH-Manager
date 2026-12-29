import { describe, expect, it } from 'vitest';

import { inspectChange } from '@main/database/sql/writing/inspect-change.js';
import type { Quoting } from '@main/database/sql/writing/sql-tokens.js';

const MYSQL: Quoting = { engine: 'mysql', hasBackslashEscapes: true, hasAnsiQuotes: false };
const MYSQL_PLAIN: Quoting = { ...MYSQL, hasBackslashEscapes: false };
const MYSQL_ANSI: Quoting = { ...MYSQL, hasAnsiQuotes: true };
const POSTGRES: Quoting = { engine: 'postgresql', hasBackslashEscapes: false, hasAnsiQuotes: true };
const POSTGRES_OLD: Quoting = { ...POSTGRES, hasBackslashEscapes: true };

const REFUSED: unknown = expect.objectContaining({ code: 'DATABASE_CHANGE_REFUSED' });
const everyRow = (sql: string, quoting: Quoting): boolean => inspectChange(sql, quoting).changesEveryRow;

describe('inspectChange', () => {
  it.each([
    'INSERT INTO t VALUES (1)',
    'insert t select * from u',
    'UPDATE t SET a = 1 WHERE id = 1',
    '/* why */ -- today\n # more\n DELETE FROM t WHERE id = 1 ;; -- done',
    'REPLACE INTO t VALUES (1)',
    'WITH x AS (SELECT 1 AS id) DELETE FROM t WHERE id IN (SELECT id FROM x)',
    "UPDATE t SET a = 'x; DROP TABLE t' WHERE id = 1",
    "UPDATE t SET a = 'it\\'s; DROP TABLE t' WHERE id = 1",
    'UPDATE t SET a = "say ""hi""; DROP TABLE t" WHERE id = 1',
    'UPDATE t SET `a``;b` = 1 WHERE id = 1',
    'UPDATE t SET a = 5--3 WHERE id = 1',
    "INSERT INTO t SET a = REPLACE('a', 'b', 'c')",
    'INSERT INTO t VALUES (1) ON DUPLICATE KEY UPDATE a = 1',
  ])('allows for MySQL: %s', (sql) => {
    expect(everyRow(sql, MYSQL)).toBe(false);
  });

  it.each([
    'INSERT INTO t VALUES (1) ON CONFLICT (id) DO UPDATE SET a = 1 RETURNING id',
    'WITH x AS (SELECT 1), y(a) AS MATERIALIZED (SELECT 2) UPDATE t SET a = 1 FROM x WHERE id = 1',
    "UPDATE t SET a = $a$ it's; DROP TABLE t $b$ $a$ WHERE id = 1",
    "UPDATE t SET a = E'it\\'s; DROP' WHERE id = 1",
    "UPDATE t SET a = 'C:\\' WHERE id = 1",
    "UPDATE t SET a = b #>> '{x}' WHERE id = 1",
    'UPDATE t SET a = 1 WHERE id IN (SELECT id FROM u FOR UPDATE)',
    'WITH update AS (SELECT 1) UPDATE t SET a = 1 WHERE id = 1',
  ])('allows for PostgreSQL: %s', (sql) => {
    expect(everyRow(sql, POSTGRES)).toBe(false);
  });

  it.each([
    '',
    ';',
    '-- nothing',
    'SELECT 1',
    'DROP TABLE t',
    'TRUNCATE t',
    'ALTER TABLE t ADD a int',
    'SET autocommit = 1',
    'CALL wipe()',
    'DO wipe()',
    'COMMIT',
    'BEGIN; DELETE FROM t WHERE id = 1',
    "LOAD DATA INFILE 'x' INTO TABLE t",
    'EXPLAIN DELETE FROM t WHERE id = 1',
    'SET STATEMENT autocommit = 1 FOR DELETE FROM t WHERE id = 1',
    'EXECUTE wipe',
    'PREPARE x FROM y',
    '(DELETE FROM t WHERE id = 1)',
    'deletes FROM t WHERE id = 1',
    '\ufeffDELETE FROM t WHERE id = 1',
    'MERGE INTO t USING u ON t.id = u.id WHEN MATCHED THEN DELETE',
    'DELETE FROM t WHERE id = 1; DROP TABLE t',
    'DELETE FROM t WHERE id = 1;/**/COMMIT',
    'WITH x AS (SELECT 1) SELECT * FROM x',
    'WITH x AS (SELECT 1)',
    'WITH insert AS (SELECT 1) MERGE INTO t USING u ON a = b WHEN MATCHED THEN DELETE',
    'DELETE /*! FROM t */ WHERE id = 1',
    'DELETE FROM t /*M!100100 WHERE id = 1 */',
    'DELETE FROM t /*!50000 */ WHERE id = 1',
    'DELETE FROM t /* a /* b */ WHERE id = 1 */',
    'DELETE FROM t -- a\rWHERE id = 1',
    'DELETE FROM t WHERE id = 1 /* never closed',
    "DELETE FROM t WHERE a = 'never closed",
    'DELETE FROM t WHERE (id = 1',
    'DELETE FROM t WHERE id = 1)',
    'DELETE FROM t WHERE id = 1 \0',
    "INSERT INTO t SELECT * FROM u INTO OUTFILE '/tmp/x'",
    "INSERT t SELECT * FROM u INTO DUMPFILE '/tmp/x'",
    'INSERT INTO t SELECT a FROM u INTO @x',
    'DELETE HISTORY FROM t',
  ])('refuses for every server: %j', (sql) => {
    for (const quoting of [MYSQL, MYSQL_PLAIN, MYSQL_ANSI, POSTGRES, POSTGRES_OLD]) {
      expect(() => inspectChange(sql, quoting), quoting.engine).toThrow(REFUSED);
    }
  });

  it.each([
    'REPLACE INTO t VALUES (1)',
    'WITH x AS (DELETE FROM t RETURNING *) UPDATE u SET a = 1 WHERE id = 1',
    'WITH x AS (DELETE FROM t RETURNING *) SELECT * FROM x',
    'WITH x AS (WITH y AS (SELECT 1) DELETE FROM t) INSERT INTO u VALUES (1)',
    'WITH x AS (/* a */ MERGE INTO t USING u ON a = b WHEN MATCHED THEN DELETE) DELETE FROM u WHERE id = 1',
    'DELETE FROM t WHERE id = $1',
    "UPDATE t SET a = E'a'\n'b\\'; DROP TABLE t --' WHERE id = 1",
    'UPDATE t SET a = 1$$ WHERE $$',
    "UPDATE t SET a = 1E'\\' WHERE '",
    'UPDATE t SET a = $a$ never closed $b$ WHERE id = 1',
  ])('refuses for PostgreSQL: %j', (sql) => {
    expect(() => inspectChange(sql, POSTGRES)).toThrow(REFUSED);
  });

  it('refuses what depends on the settings of the server', () => {
    const sql = "UPDATE t SET a = 'x\\'; DROP TABLE t; -- ' WHERE id = 1";

    expect(everyRow(sql, MYSQL)).toBe(false);
    expect(() => inspectChange(sql, MYSQL_PLAIN)).toThrow(REFUSED);
    expect(() => inspectChange(sql, POSTGRES)).toThrow(REFUSED);
    expect(() => inspectChange(sql, POSTGRES_OLD)).toThrow(REFUSED);
    expect(() => inspectChange('DELETE FROM t WHERE a = $$ x $$', MYSQL)).toThrow(REFUSED);
    expect(() => inspectChange("DELETE /*+ SET_VAR(sql_mode='') */ FROM t WHERE id = 1", MYSQL)).toThrow(REFUSED);
  });

  it.each([
    'UPDATE t SET a = 1',
    'DELETE FROM t;',
    'DELETE FROM t LIMIT 5',
    'UPDATE t SET a = (SELECT b FROM u WHERE u.id = 1)',
    "UPDATE t SET a = 'x WHERE id = 1'",
    'UPDATE t SET a = 1 -- WHERE id = 1',
    'UPDATE t SET a = 1 /* WHERE id = 1 */',
    'UPDATE t SET t.where = 1',
    'WITH x AS (SELECT 1 WHERE true) DELETE FROM t',
    'WITH delete AS (SELECT 1) DELETE FROM t USING u',
  ])('sees that every row is meant: %s', (sql) => {
    expect(everyRow(sql, MYSQL)).toBe(true);
    expect(everyRow(sql, POSTGRES)).toBe(true);
  });

  it('sees it also through the quotes of one server', () => {
    expect(everyRow('UPDATE t SET a = 1 # WHERE id = 1', MYSQL)).toBe(true);
    expect(everyRow('UPDATE t SET a = `where`', MYSQL)).toBe(true);
    expect(everyRow('UPDATE t SET a = @where', MYSQL)).toBe(true);
    expect(everyRow('UPDATE t SET a = "x\\" WHERE id = 1"', MYSQL)).toBe(true);
    expect(everyRow('UPDATE t SET a = "x\\" WHERE id = 1', MYSQL_ANSI)).toBe(false);
    expect(everyRow('UPDATE t SET a = "where"', POSTGRES)).toBe(true);
    expect(everyRow('UPDATE t SET a = $x$ WHERE $x$', POSTGRES)).toBe(true);
    expect(everyRow('DELETE FROM t RETURNING id AS where', POSTGRES)).toBe(true);
  });

  it('leaves out what stands around the command', () => {
    expect(inspectChange('/* a */ DELETE FROM t WHERE id = 1 ; -- b', MYSQL).sql).toBe('DELETE FROM t WHERE id = 1');
  });

  it('stays fast on a long text', () => {
    const startedAt = performance.now();

    everyRow(`INSERT INTO t VALUES ('${"''".repeat(2_000_000)}')`, MYSQL);
    expect(() => inspectChange('/*'.repeat(500_000), MYSQL)).toThrow(REFUSED);

    expect(performance.now() - startedAt).toBeLessThan(5000);
  });
});
