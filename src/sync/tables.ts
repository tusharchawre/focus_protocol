// What syncs between the phone and the Mac, and how rows are matched. Shared by the app and the
// Mac's server (mac/server.ts), so no '@/' imports here.
//
// Every change to these tables is logged by triggers in sync_change (migration v20): 'up' for an
// insert or update, 'del' for a delete, with the time. Sync sends the rows behind the changes;
// the receiver keeps the newest change per row (last write wins). Append-only tables only ever
// add rows, so for them sync is a union.

export type SyncTable = {
  name: string;
  /** How the same row is found on both sides. */
  key: string;
  /** Append-only tables can't be updated (their triggers refuse): insert-or-ignore only. */
  mode: 'append' | 'mutable';
  /** Matched by a natural key: the receiver keeps its own id. */
  ownId?: boolean;
};

/** Parents before children: the first sync sends them in this order (foreign keys are on). */
export const SYNC_TABLES: SyncTable[] = [
  { name: 'settings', key: 'key', mode: 'mutable' },
  { name: 'app_info', key: 'package', mode: 'mutable' },
  { name: 'app_rule', key: 'app_or_domain', mode: 'mutable', ownId: true },
  { name: 'routine', key: 'id', mode: 'mutable' },
  { name: 'habit', key: 'id', mode: 'mutable' },
  { name: 'activity_tag', key: 'id', mode: 'mutable' },
  { name: 'allow_log_delete', key: 'habit_id', mode: 'mutable' },
  { name: 'habit_quota_change', key: 'id', mode: 'append' },
  { name: 'habit_log', key: 'id', mode: 'append' },
  { name: 'session', key: 'id', mode: 'mutable' },
  { name: 'device_event', key: 'id', mode: 'append' },
  { name: 'focus_confirmation', key: 'id', mode: 'append' },
  { name: 'junk_override', key: 'id', mode: 'append' },
  { name: 'phone_on_check', key: 'id', mode: 'append' },
  { name: 'journal_entry', key: 'id', mode: 'append' },
  { name: 'day_mark', key: 'id', mode: 'append' },
  { name: 'first_junk_reason', key: 'id', mode: 'append' },
];

export const TABLE = new Map(SYNC_TABLES.map((t) => [t.name, t]));

/** Rows made on the Mac are numbered from here, so they never clash with the phone's. */
export const MAC_FIRST_ID = 1_000_000_000_000;

const NOW_MS = "CAST(ROUND((julianday('now') - 2440587.5) * 86400000) AS INTEGER)";

/**
 * Migration v20: the change log, its triggers and a backfill of every existing row (time 0, so
 * any real edit is newer). sync_state holds this device's pairing and how far it has synced; it
 * is not synced itself.
 */
export function syncMigrationSql(): string {
  const parts = [
    `CREATE TABLE sync_change (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      tbl TEXT NOT NULL,
      rid TEXT NOT NULL,
      op TEXT NOT NULL CHECK (op IN ('up', 'del')),
      at INTEGER NOT NULL,
      origin TEXT NOT NULL DEFAULT 'local' CHECK (origin IN ('local', 'peer'))
    );
    CREATE INDEX sync_change_row ON sync_change (tbl, rid, at);
    CREATE INDEX sync_change_local ON sync_change (origin, seq);
    CREATE TABLE sync_flag (applying INTEGER NOT NULL);
    INSERT INTO sync_flag (applying) VALUES (0);
    CREATE TABLE sync_state (key TEXT PRIMARY KEY, value TEXT NOT NULL);`,
  ];
  for (const t of SYNC_TABLES) {
    const when = 'WHEN (SELECT applying FROM sync_flag) = 0';
    const log = (row: 'NEW' | 'OLD', op: string) =>
      `INSERT INTO sync_change (tbl, rid, op, at) VALUES ('${t.name}', CAST(${row}.${t.key} AS TEXT), '${op}', ${NOW_MS});`;
    parts.push(
      `CREATE TRIGGER sync_${t.name}_ins AFTER INSERT ON ${t.name} ${when} BEGIN ${log('NEW', 'up')} END;`,
      `CREATE TRIGGER sync_${t.name}_upd AFTER UPDATE ON ${t.name} ${when} BEGIN ${log('NEW', 'up')} END;`,
      `CREATE TRIGGER sync_${t.name}_del AFTER DELETE ON ${t.name} ${when} BEGIN ${log('OLD', 'del')} END;`,
      `INSERT INTO sync_change (tbl, rid, op, at) SELECT '${t.name}', CAST(${t.key} AS TEXT), 'up', 0 FROM ${t.name};`,
    );
  }
  return parts.join('\n');
}
