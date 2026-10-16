import type { SQLiteDatabase } from 'expo-sqlite';

import { migrations } from './schema';

export class InvalidBackupError extends Error {}

/** Throws InvalidBackupError unless `db` is a Focus Protocol database this version can open. */
export async function checkBackup(db: SQLiteDatabase) {
  try {
    const tables = await db.getAllAsync<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table'",
    );
    const names = new Set(tables.map((t) => t.name));
    const version = (await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version'))
      ?.user_version;
    if (!names.has('habit') || !names.has('habit_log') || !version) throw new Error();
    if (version > migrations.length) {
      throw new InvalidBackupError('This backup is from a newer version of the app.');
    }
  } catch (error) {
    if (error instanceof InvalidBackupError) throw error;
    throw new InvalidBackupError("That file isn't a Focus Protocol backup.");
  }
}
