import { describe, expect, it } from 'vitest';

import { toCsvLine } from '@main/database/sql/csv.js';
import { assertReadOnly } from '@main/database/sql/read-only.js';

describe('assertReadOnly', () => {
  it.each([
    'SELECT * FROM orders',
    '  select 1;',
    'SHOW TABLES',
    'DESCRIBE orders',
    'explain select 1',
    'WITH recent AS (SELECT 1) SELECT * FROM recent',
    '(SELECT 1) UNION (SELECT 2)',
    '-- today\nSELECT 1',
    '# today\nSELECT 1',
    '/* today */ SELECT 1',
    '-- today\r\nSELECT 1',
    '/* a */ /* b */ SELECT 1',
  ])('allows %j', (sql) => {
    expect(() => {
      assertReadOnly(sql);
    }).not.toThrow();
  });

  it.each([
    'DROP TABLE orders',
    'truncate orders',
    'UPDATE orders SET total = 0',
    'DELETE FROM orders',
    'INSERT INTO orders VALUES (1)',
    'CALL archive()',
    'SET GLOBAL max_connections = 1',
    'GRANT ALL ON *.* TO x',
    'ANALYZE DELETE FROM orders',
    'COMMIT',
    'selection',
    '',
    '/* SELECT */ DROP TABLE orders',
    '-- SELECT\nDROP TABLE orders',
    '/*!50000 DROP TABLE orders */',
    'SELECT 1 /*! INTO OUTFILE "/tmp/x" */',
    'SELECT 1 /*M! INTO @a */',
    "SELECT * INTO OUTFILE '/tmp/x' FROM orders",
    "SELECT 1 INTO/**/DUMPFILE '/tmp/x'",
    "COPY orders TO PROGRAM 'cat'",
    'SELECT * FROM orders FOR SHARE',
    'SELECT * FROM orders for/* a */ share',
    'SELECT * FROM orders LOCK IN -- x\nSHARE MODE',
    '/* /* */ SELECT */ DROP TABLE orders',
    '-- \rSELECT 1\n DROP TABLE orders',
    '-- \rCOPY orders TO STDOUT --\nSELECT 1',
  ])('refuses %j', (sql) => {
    expect(() => {
      assertReadOnly(sql);
    }).toThrow(expect.objectContaining({ code: 'DATABASE_READ_ONLY' }));
  });

  it('stays fast on a long text that never becomes a command', () => {
    const startedAt = performance.now();
    expect(() => {
      assertReadOnly(`${'/* '.repeat(50_000)}${' ('.repeat(50_000)}x`);
    }).toThrow();
    expect(() => {
      assertReadOnly(`SELECT ${'for/*'.repeat(30_000)}`);
    }).not.toThrow();
    expect(performance.now() - startedAt).toBeLessThan(1500);
  });
});

describe('toCsvLine', () => {
  it('quotes only what needs it, and keeps a missing value empty', () => {
    expect(toCsvLine(['1', null, 'a,b', 'say "hi"', 'two\nlines', 'ș'])).toBe(
      '1,,"a,b","say ""hi""","two\nlines",ș\r\n',
    );
  });
});
