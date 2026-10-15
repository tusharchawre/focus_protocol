import type { SQLiteDatabase } from 'expo-sqlite';

import { notifyDbChanged } from './events';
import { ensureDefaultSettings } from './repos/settings';
import { ensureDefaultAppRules } from './repos/tracking';
import { migrations } from './schema';

export const DATABASE_NAME = 'focus-protocol.db';

/** How long a connection waits for another one's lock before giving up. */
export const BUSY_TIMEOUT_MS = 5000;

/**
 * Runs on open: enables FKs, applies migrations newer than user_version, then fills in
 * any missing settings and app tags with defaults.
 */
export async function migrate(db: SQLiteDatabase) {
  // busy_timeout: another connection (the background sync) may hold a lock for a moment;
  // wait for it instead of failing with "database is locked".
  await db.execAsync(
    `PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;`,
  );
  const row = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  const current = row?.user_version ?? 0;

  for (let version = current + 1; version <= migrations.length; version++) {
    await db.withExclusiveTransactionAsync(async (tx) => {
      const migration = migrations[version - 1];
      if (typeof migration === 'string') await tx.execAsync(migration);
      else await migration(tx);
      await tx.execAsync(`PRAGMA user_version = ${version}`);
    });
  }
  await ensureDefaultSettings(db);
  await ensureDefaultAppRules(db);
}

/** Dev only: drops every table and re-runs migrations. */
export async function resetDatabase(db: SQLiteDatabase) {
  const tables = await db.getAllAsync<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
  );
  await db.execAsync('PRAGMA foreign_keys = OFF;');
  for (const { name } of tables) {
    await db.execAsync(`DROP TABLE IF EXISTS "${name}";`);
  }
  await db.execAsync('PRAGMA user_version = 0;');
  await migrate(db);
  notifyDbChanged();
}
