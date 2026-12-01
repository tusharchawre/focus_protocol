// Collecting this device's changes and applying the other device's. Pure SQL over the
// expo-sqlite async API, so the phone (expo-sqlite) and the Mac's server (bun:sqlite behind the
// same API) run the same code. No '@/' imports: the Mac's server bundles this file.
import { TABLE } from './tables';

export type SyncDb = {
  execAsync(sql: string): Promise<void>;
  runAsync(sql: string, ...params: unknown[]): Promise<unknown>;
  getAllAsync<T>(sql: string, ...params: unknown[]): Promise<T[]>;
  getFirstAsync<T>(sql: string, ...params: unknown[]): Promise<T | null>;
};

export type Change = {
  tbl: string;
  rid: string;
  op: 'up' | 'del';
  at: number;
  /** The row as it is now ('up' only). */
  row?: Record<string, unknown>;
};

export type Batch = { changes: Change[]; next: number; more: boolean };

type LogRow = { seq: number; tbl: string; rid: string; op: 'up' | 'del'; at: number };

/** Up to `limit` of this device's own changes after `since`, each with its row. */
export async function collect(db: SyncDb, since: number, limit = 2000): Promise<Batch> {
  const log = await db.getAllAsync<LogRow>(
    `SELECT seq, tbl, rid, op, at FROM sync_change
     WHERE origin = 'local' AND seq > ? ORDER BY seq LIMIT ?`,
    since,
    limit,
  );
  // The same row changed twice in one batch: its last change is enough.
  const last = new Map<string, LogRow>();
  for (const entry of log) last.set(`${entry.tbl}\u0000${entry.rid}`, entry);
  const changes: Change[] = [];
  for (const entry of log) {
    if (last.get(`${entry.tbl}\u0000${entry.rid}`) !== entry) continue;
    const table = TABLE.get(entry.tbl);
    if (!table) continue;
    if (entry.op === 'del') {
      changes.push({ tbl: entry.tbl, rid: entry.rid, op: 'del', at: entry.at });
      continue;
    }
    const row = await db.getFirstAsync<Record<string, unknown>>(
      `SELECT * FROM ${table.name} WHERE ${table.key} = ?`,
      keyValue(table.key, entry.rid),
    );
    // Gone since: its delete comes later in the log.
    if (row) changes.push({ tbl: entry.tbl, rid: entry.rid, op: 'up', at: entry.at, row });
  }
  return {
    changes,
    next: log.length ? log[log.length - 1].seq : since,
    more: log.length === limit,
  };
}

/** Text keys stay text; ids go back to numbers so they match the column. */
function keyValue(key: string, rid: string): string | number {
  return key === 'id' || key === 'habit_id' ? Number(rid) : rid;
}

/**
 * Applies the other device's changes in their order. Run it inside one transaction (the phone:
 * withExclusiveTransactionAsync; the Mac: BEGIN on the sync connection), so a failure leaves
 * nothing half-applied, the flag included. A row changed here more recently keeps this side's
 * version (last write wins). Applied changes are logged as 'peer': never sent back, but they
 * count for "more recent".
 */
export async function apply(
  db: SyncDb,
  changes: Change[],
): Promise<{ applied: number; skipped: number; same: number }> {
  let applied = 0;
  let skipped = 0;
  // Already here as sent (a full sync sends everything again): nothing to do, nothing logged.
  let same = 0;
  await db.execAsync('UPDATE sync_flag SET applying = 1');
  {
    for (const change of changes) {
      const table = TABLE.get(change.tbl);
      if (!table) {
        skipped++;
        continue;
      }
      const latest = await db.getFirstAsync<{ at: number | null }>(
        'SELECT max(at) AS at FROM sync_change WHERE tbl = ? AND rid = ?',
        change.tbl,
        change.rid,
      );
      if (latest?.at != null && latest.at > change.at) {
        skipped++;
        continue;
      }
      if (latest?.at != null && latest.at === change.at) {
        const here = await db.getFirstAsync<{ x: number }>(
          `SELECT 1 AS x FROM ${table.name} WHERE ${table.key} = ?`,
          keyValue(table.key, change.rid),
        );
        if (change.op === 'del' ? !here : here) {
          same++;
          continue;
        }
      }
      if (change.op === 'del') {
        await db.runAsync(
          `DELETE FROM ${table.name} WHERE ${table.key} = ?`,
          keyValue(table.key, change.rid),
        );
      } else if (change.row) {
        const columns = Object.keys(change.row).filter((c) => !(table.ownId && c === 'id'));
        const values = columns.map((c) => change.row![c]);
        const marks = columns.map(() => '?').join(', ');
        const list = columns.join(', ');
        if (table.mode === 'append') {
          // Already there (or the same reversal made on both sides): keep one. Anything else,
          // like a missing parent, fails the batch.
          await db.runAsync(
            `INSERT INTO ${table.name} (${list}) VALUES (${marks}) ON CONFLICT DO NOTHING`,
            ...values,
          );
        } else {
          const set = columns
            .filter((c) => c !== table.key)
            .map((c) => `${c} = excluded.${c}`)
            .join(', ');
          await db.runAsync(
            `INSERT INTO ${table.name} (${list}) VALUES (${marks})
             ON CONFLICT(${table.key}) DO ${set ? `UPDATE SET ${set}` : 'NOTHING'}`,
            ...values,
          );
        }
      }
      await db.runAsync(
        `INSERT INTO sync_change (tbl, rid, op, at, origin) VALUES (?, ?, ?, ?, 'peer')`,
        change.tbl,
        change.rid,
        change.op,
        change.at,
      );
      applied++;
    }
  }
  await db.execAsync('UPDATE sync_flag SET applying = 0');
  return { applied, skipped, same };
}

/** How many of this device's own changes come after `since` (a sync's size, for its progress). */
export async function countPending(db: SyncDb, since: number): Promise<number> {
  const row = await db.getFirstAsync<{ n: number }>(
    "SELECT count(*) AS n FROM sync_change WHERE origin = 'local' AND seq > ?",
    since,
  );
  return row?.n ?? 0;
}

/** The last of this device's own changes (where a full sync leaves the counters). */
export async function lastLocalSeq(db: SyncDb): Promise<number> {
  const row = await db.getFirstAsync<{ seq: number | null }>(
    "SELECT max(seq) AS seq FROM sync_change WHERE origin = 'local'",
  );
  return row?.seq ?? 0;
}

/** This device's sync bookkeeping (sync_state): pairing, how far it has sent and received. */
export async function getState(db: SyncDb, key: string): Promise<string | null> {
  const row = await db.getFirstAsync<{ value: string }>(
    'SELECT value FROM sync_state WHERE key = ?',
    key,
  );
  return row?.value ?? null;
}

export async function setState(db: SyncDb, key: string, value: string | null): Promise<void> {
  if (value === null) await db.runAsync('DELETE FROM sync_state WHERE key = ?', key);
  else {
    await db.runAsync(
      'INSERT INTO sync_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      key,
      value,
    );
  }
}

/**
 * Mac only: number new rows from MAC_FIRST_ID up in every AUTOINCREMENT table, so they never
 * clash with the phone's. Rows copied from the phone keep their own ids.
 */
export async function seedMacIds(db: SyncDb, first: number): Promise<void> {
  const tables = await db.getAllAsync<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND sql LIKE '%AUTOINCREMENT%'",
  );
  for (const { name } of tables) {
    await db.runAsync(
      `INSERT INTO sqlite_sequence (name, seq) SELECT ?, ? WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = ?)`,
      name,
      first,
      name,
    );
    await db.runAsync(
      'UPDATE sqlite_sequence SET seq = ? WHERE name = ? AND seq < ?',
      first,
      name,
      first,
    );
  }
}
