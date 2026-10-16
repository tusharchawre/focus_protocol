// Tests only: expo-sqlite's async API over bun:sqlite, migrated by the app's own runner.

import { Database } from 'bun:sqlite';
import type { SQLiteDatabase } from 'expo-sqlite';

import { migrate } from '../migrate';

/** expo-sqlite's async API over a bun:sqlite database. Every call yields first, like the app. */
export function adapt(raw: Database): SQLiteDatabase {
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
  const db = {
    async execAsync(sql: string) {
      await tick();
      raw.exec(sql);
    },
    async runAsync(sql: string, ...params: unknown[]) {
      await tick();
      const result = raw.query(sql).run(...(params.flat() as never[]));
      return { lastInsertRowId: Number(result.lastInsertRowid), changes: result.changes };
    },
    async getFirstAsync(sql: string, ...params: unknown[]) {
      await tick();
      return raw.query(sql).get(...(params.flat() as never[]));
    },
    async getAllAsync(sql: string, ...params: unknown[]) {
      await tick();
      return raw.query(sql).all(...(params.flat() as never[]));
    },
    async withExclusiveTransactionAsync(task: (tx: unknown) => Promise<void>) {
      raw.exec('BEGIN');
      try {
        await task(db);
        raw.exec('COMMIT');
      } catch (error) {
        raw.exec('ROLLBACK');
        throw error;
      }
    },
  };
  return db as unknown as SQLiteDatabase;
}

/** A fresh in-memory database, migrated to the latest version with the default settings. */
export async function testDb() {
  const raw = new Database(':memory:');
  const db = adapt(raw);
  await migrate(db);
  return { raw, db };
}
