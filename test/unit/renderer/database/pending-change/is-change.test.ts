import { describe, expect, it } from 'vitest';

import { isChange } from '@renderer/database/pending-change/is-change.js';

describe('isChange in both languages', () => {
  it.each([
    ['UPDATE orders SET total = 1', true],
    ['insert into orders values (1)', true],
    ['Delete From orders', true],
    ['\n\t -- first\n/* second */ UPDATE orders SET total = 1', true],
    ['SELECT 1', false],
    ["SELECT 'UPDATE orders'", false],
    ['(SELECT 1)', false],
    ['EXPLAIN UPDATE orders SET total = 1', false],
    ['DROP TABLE orders', false],
    ['updates', false],
    ['-- UPDATE orders', false],
    ['/* never closed UPDATE orders', false],
    ['', false],
    ['; UPDATE orders SET total = 1', false],
    ['WITH old AS (SELECT 1) UPDATE orders SET total = 1', true],
    ['WITH RECURSIVE a (id) AS (SELECT 1), b AS (SELECT 2) DELETE FROM orders', true],
    ['WITH old AS (SELECT 1) SELECT * FROM old', false],
    ['WITH old AS (SELECT 1) /* DELETE */ SELECT 1', false],
    ["WITH old AS (SELECT ')' AS mark) SELECT 'DELETE'", false],
    ["WITH old AS (SELECT 'it''s (' AS mark) DELETE FROM orders", true],
    ['WITH old AS (SELECT 1) (SELECT 1)', false],
    ['(WITH old AS (SELECT 1) SELECT 1) DELETE', false],
    ['WITH old AS (SELECT 1); DELETE FROM orders', false],
    ['WITH old AS (SELECT 1', false],
    ['WITH', false],
  ])('%j is %s', (sql, expected) => {
    expect([isChange(sql, 'mysql'), isChange(sql, 'postgresql')]).toEqual([expected, expected]);
  });
});

describe('isChange for MySQL', () => {
  it.each([
    ['# SELECT\nUPDATE orders SET total = 1', true],
    ['REPLACE INTO orders VALUES (1)', true],
    // The first end closes all of it.
    ['/* a /* b */ UPDATE orders SET total = 1', true],
    ['/*! UPDATE orders SET total = 1 */', false],
    ['/*M! UPDATE orders SET total = 1 */', false],
    ['WITH old AS (SELECT 1 # )\n) DELETE FROM orders', true],
    ['WITH `a) DELETE` AS (SELECT 1) SELECT 1', false],
    ['WITH `a``)` AS (SELECT 1) DELETE FROM orders', true],
    [String.raw`WITH old AS (SELECT 'it\'s )') DELETE FROM orders`, true],
    ['WITH old AS (SELECT ")") DELETE FROM orders', true],
    // Without a space these are two minus signs.
    ['WITH old AS (SELECT 1--1) DELETE FROM orders', true],
  ])('%j is %s', (sql, expected) => {
    expect(isChange(sql, 'mysql')).toBe(expected);
  });
});

describe('isChange for PostgreSQL', () => {
  it.each([
    ['/* a /* b */ still a comment */ UPDATE orders SET total = 1', true],
    ['/* a /* b */ UPDATE orders SET total = 1', false],
    ['--SELECT\nDELETE FROM orders', true],
    ['# UPDATE\nUPDATE orders SET total = 1', false],
    ['REPLACE INTO orders VALUES (1)', false],
    ['WITH old AS (SELECT $$ ) $$) DELETE FROM orders', true],
    ['WITH old AS (SELECT $a$ $$ ) $b$ $a$) DELETE FROM orders', true],
    ['WITH old AS (SELECT $$ never closed) DELETE FROM orders', false],
    ['WITH old AS (SELECT $1) DELETE FROM orders WHERE id = $2', true],
    ['WITH "a) DELETE" AS (SELECT 1) SELECT 1', false],
    // Only E'…' has escapes, so the first text ends at its second quote.
    [String.raw`WITH old AS (SELECT '\') DELETE FROM orders`, true],
    [String.raw`WITH old AS (SELECT E'\')') DELETE FROM orders`, true],
    ['WITH old AS NOT MATERIALIZED (SELECT 1) INSERT INTO orders SELECT 1', true],
    ['WITH update AS (SELECT 1) SELECT * FROM update', false],
    // The main command reads, so the way for queries gets it, and refuses it.
    ['WITH gone AS (DELETE FROM orders RETURNING *) SELECT * FROM gone', false],
  ])('%j is %s', (sql, expected) => {
    expect(isChange(sql, 'postgresql')).toBe(expected);
  });

  it('judges a very long text in time', () => {
    const long = `WITH old AS (SELECT '${'('.repeat(1_000_000)}') DELETE FROM orders`;
    expect(isChange(long, 'postgresql')).toBe(true);
    expect(isChange(long.replaceAll("'", ''), 'postgresql')).toBe(false);
  });
});
