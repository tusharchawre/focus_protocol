import { describe, expect, test } from 'bun:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.FP_DATA_DIR = mkdtempSync(join(tmpdir(), 'fp-mac-'));
const { runSql } = await import('./server');

describe('runSql: the ops remote-sqlite sends', () => {
  test('exec, run with positional and named values, all, get', () => {
    runSql({
      op: 'exec',
      sql: 'CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT); PRAGMA user_version = 3',
    });
    const r = runSql({ op: 'run', sql: 'INSERT INTO t (name) VALUES (?)', params: ['a'] }) as {
      lastInsertRowId: number;
      changes: number;
    };
    expect(r).toEqual({ lastInsertRowId: 1, changes: 1 });
    runSql({ op: 'run', sql: 'INSERT INTO t (name) VALUES ($name)', params: { $name: 'b' } });
    expect(runSql({ op: 'all', sql: 'SELECT name FROM t ORDER BY id' })).toEqual([
      { name: 'a' },
      { name: 'b' },
    ]);
    expect(runSql({ op: 'get', sql: 'SELECT name FROM t WHERE id = ?', params: [9] })).toBeNull();
    expect(runSql({ op: 'get', sql: 'PRAGMA user_version' })).toEqual({ user_version: 3 });
  });
  test('a transaction across calls rolls back as one', () => {
    runSql({ op: 'exec', sql: 'BEGIN IMMEDIATE' });
    runSql({ op: 'run', sql: "INSERT INTO t (name) VALUES ('c')" });
    runSql({ op: 'exec', sql: 'ROLLBACK' });
    expect(runSql({ op: 'all', sql: "SELECT * FROM t WHERE name = 'c'" })).toEqual([]);
  });
});
