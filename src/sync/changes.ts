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

/** Ids per IN (…) query: well under SQLite's 32,766 bound parameters. */
const CHUNK = 400;
/** Bound values per multi-row insert (SQLite allows 32,766; Android's older builds 999). */
const MAX_PARAMS = 900;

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
  // The rows behind the 'up' changes, a few hundred per query per table (one query per row
  // made a big sync slow on the phone, where every call crosses the bridge).
  const rows = new Map<string, Record<string, unknown>>();
  const wanted = new Map<string, string[]>();
  for (const entry of last.values()) {
    if (entry.op !== 'up' || !TABLE.has(entry.tbl)) continue;
    const list = wanted.get(entry.tbl) ?? [];
    list.push(entry.rid);
    wanted.set(entry.tbl, list);
  }
  for (const [tbl, rids] of wanted) {
    const table = TABLE.get(tbl)!;
    for (let i = 0; i < rids.length; i += CHUNK) {
      const part = rids.slice(i, i + CHUNK);
      const found = await db.getAllAsync<Record<string, unknown>>(
        `SELECT * FROM ${table.name} WHERE ${table.key} IN (${part.map(() => '?').join(', ')})`,
        ...part.map((rid) => keyValue(table.key, rid)),
      );
      for (const row of found) rows.set(`${tbl}\u0000${String(row[table.key])}`, row);
    }
  }
  const changes: Change[] = [];
  for (const entry of log) {
    const id = `${entry.tbl}\u0000${entry.rid}`;
    if (last.get(id) !== entry || !TABLE.has(entry.tbl)) continue;
    if (entry.op === 'del') {
      changes.push({ tbl: entry.tbl, rid: entry.rid, op: 'del', at: entry.at });
      continue;
    }
    const row = rows.get(id);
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
  // Each row's latest change here, read up front a few hundred at a time (one query per change
  // was most of a big sync's time on the phone).
  const latest = new Map<string, number>();
  const byTable = new Map<string, Set<string>>();
  for (const change of changes) {
    const set = byTable.get(change.tbl) ?? new Set<string>();
    set.add(change.rid);
    byTable.set(change.tbl, set);
  }
  for (const [tbl, set] of byTable) {
    const rids = [...set];
    for (let i = 0; i < rids.length; i += CHUNK) {
      const part = rids.slice(i, i + CHUNK);
      const found = await db.getAllAsync<{ rid: string; at: number }>(
        `SELECT rid, max(at) AS at FROM sync_change
         WHERE tbl = ? AND rid IN (${part.map(() => '?').join(', ')}) GROUP BY rid`,
        tbl,
        ...part,
      );
      for (const r of found) latest.set(`${tbl}\u0000${r.rid}`, r.at);
    }
  }
  const logged: Change[] = [];
  // Append-only rows wait here and go in as multi-row inserts (most of a big sync is the
  // phone's events); anything else flushes them first, so the order holds (parents first).
  let pending: { table: string; list: string; width: number; values: unknown[][] } | null = null;
  const flush = async () => {
    if (!pending) return;
    const { table, list, width, values } = pending;
    pending = null;
    const per = Math.max(1, Math.floor(MAX_PARAMS / width));
    for (let i = 0; i < values.length; i += per) {
      const part = values.slice(i, i + per);
      const row = `(${Array.from({ length: width }, () => '?').join(', ')})`;
      await db.runAsync(
        `INSERT INTO ${table} (${list}) VALUES ${part.map(() => row).join(', ')} ON CONFLICT DO NOTHING`,
        ...part.flat(),
      );
    }
  };
  await db.execAsync('UPDATE sync_flag SET applying = 1');
  for (const change of changes) {
    const table = TABLE.get(change.tbl);
    if (!table) {
      skipped++;
      continue;
    }
    const id = `${change.tbl}\u0000${change.rid}`;
    const at = latest.get(id);
    if (at != null && at > change.at) {
      skipped++;
      continue;
    }
    if (at != null && at === change.at) {
      await flush();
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
      await flush();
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
        if (!pending || pending.table !== table.name || pending.list !== list) {
          await flush();
          pending = { table: table.name, list, width: columns.length, values: [] };
        }
        pending.values.push(values);
      } else {
        await flush();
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
    latest.set(id, change.at);
    logged.push(change);
    applied++;
  }
  await flush();
  // The peer log in a few multi-row inserts, not one per change.
  const perLog = Math.floor(MAX_PARAMS / 4);
  for (let i = 0; i < logged.length; i += perLog) {
    const part = logged.slice(i, i + perLog);
    await db.runAsync(
      `INSERT INTO sync_change (tbl, rid, op, at, origin) VALUES ${part.map(() => "(?, ?, ?, ?, 'peer')").join(', ')}`,
      ...part.flatMap((c) => [c.tbl, c.rid, c.op, c.at]),
    );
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
