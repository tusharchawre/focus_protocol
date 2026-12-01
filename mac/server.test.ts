import { describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.FP_DATA_DIR = mkdtempSync(join(tmpdir(), 'fp-mac-'));
process.env.FP_DOWNLOADS_DIR = mkdtempSync(join(tmpdir(), 'fp-downloads-'));
const server = await import('./server');
/** The first tests use a scratch file, apart from the app's database. */
const runSql = (req: Parameters<typeof server.runSql>[0]) =>
  server.runSql({ database: 'scratch.db', ...req });

describe('runSql: the ops remote-sqlite sends', () => {
  test('exec, run with positional and named values, all, get', () => {
    runSql({
      op: 'exec',
      sql: 'CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT); PRAGMA user_version = 3',
    });
    const r = runSql({
      database: 'scratch.db',
      op: 'run',
      sql: 'INSERT INTO t (name) VALUES (?)',
      params: ['a'],
    }) as {
      lastInsertRowId: number;
      changes: number;
    };
    expect(r).toEqual({ lastInsertRowId: 1, changes: 1 });
    runSql({
      database: 'scratch.db',
      op: 'run',
      sql: 'INSERT INTO t (name) VALUES ($name)',
      params: { $name: 'b' },
    });
    expect(runSql({ op: 'all', sql: 'SELECT name FROM t ORDER BY id' })).toEqual([
      { name: 'a' },
      { name: 'b' },
    ]);
    expect(
      runSql({
        database: 'scratch.db',
        op: 'get',
        sql: 'SELECT name FROM t WHERE id = ?',
        params: [9],
      }),
    ).toBeNull();
    expect(runSql({ op: 'get', sql: 'PRAGMA user_version' })).toEqual({
      user_version: 3,
    });
  });
  test('a transaction across calls rolls back as one', () => {
    runSql({ op: 'exec', sql: 'BEGIN IMMEDIATE' });
    runSql({ op: 'run', sql: "INSERT INTO t (name) VALUES ('c')" });
    runSql({ op: 'exec', sql: 'ROLLBACK' });
    expect(runSql({ op: 'all', sql: "SELECT * FROM t WHERE name = 'c'" })).toEqual([]);
  });
});

describe('the sync server: what the phone talks to', () => {
  test('token, schema check, push and pull', async () => {
    const { database, pairCode, seedMacIds, startSyncServer } = await import('./server');
    const { adapt } = await import('../src/db/testing/test-db');
    const { migrate } = await import('../src/db/migrate');
    await migrate(adapt(database('focus-protocol.db')));
    // The app migrates through runSql, which numbers new tables from MAC_FIRST_ID; here, directly.
    seedMacIds(database('focus-protocol.db'));
    const server = startSyncServer(0);
    const base = `http://127.0.0.1:${server.port}`;
    const { token } = pairCode();
    const schema = String(
      (database('focus-protocol.db').query('PRAGMA user_version').get() as { user_version: number })
        .user_version,
    );
    const headers = { authorization: `Bearer ${token}`, 'x-schema': schema };

    expect((await fetch(`${base}/sync/hello`)).status).toBe(401);
    expect(
      (await fetch(`${base}/sync/hello`, { headers: { ...headers, 'x-schema': '3' } })).status,
    ).toBe(409);
    expect(await (await fetch(`${base}/sync/hello`, { headers })).json()).toMatchObject({
      ok: true,
    });

    const push = await fetch(`${base}/sync/push`, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({
        changes: [
          {
            tbl: 'routine',
            rid: '5',
            op: 'up',
            at: 10,
            row: { id: 5, name: 'Wake up', sort_order: 1, trigger: 'wake_up' },
          },
        ],
      }),
    });
    expect(await push.json()).toMatchObject({ ok: true, applied: 1 });
    expect(
      database('focus-protocol.db').query('SELECT name FROM routine WHERE id = 5').get(),
    ).toEqual({
      name: 'Wake up',
    });

    // The Mac's own change comes back on pull; the phone's doesn't.
    database('focus-protocol.db').exec(
      "INSERT INTO routine (name, sort_order, trigger) VALUES ('Night', 2, 'night')",
    );
    const pulled = (await (await fetch(`${base}/sync/pull?since=0`, { headers })).json()) as {
      changes: { tbl: string; row?: { id: number; name: string } }[];
    };
    const routines = pulled.changes.filter((c) => c.tbl === 'routine').map((c) => c.row);
    expect(routines).toEqual([expect.objectContaining({ name: 'Night', id: 1_000_000_000_001 })]);
    server.stop(true);
  });
});

describe('saveDownload: exports from the window', () => {
  test('saves under Downloads, never overwrites, and keeps names safe', () => {
    const first = server.saveDownload('export.md', 'one');
    const second = server.saveDownload('export.md', 'two');
    expect(first.path?.endsWith('/export.md')).toBe(true);
    expect(second.path?.endsWith('/export 2.md')).toBe(true);
    expect(readFileSync(second.path!, 'utf8')).toBe('two');
    const sneaky = server.saveDownload('../../etc/x.md', 'x');
    expect(sneaky.path?.startsWith(process.env.FP_DOWNLOADS_DIR!)).toBe(true);
    expect(server.saveDownload('///', 'x').ok).toBe(false);
  });
});
