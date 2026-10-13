import type { SQLiteDatabase } from 'expo-sqlite';

import { notifyDbChanged } from '../events';

export type ActivityTag = { id: number; habitId: number; name: string };

export async function listTags(db: SQLiteDatabase, habitId: number): Promise<ActivityTag[]> {
  const rows = await db.getAllAsync<{ id: number; habit_id: number; name: string }>(
    'SELECT * FROM activity_tag WHERE habit_id = ? ORDER BY id',
    habitId,
  );
  return rows.map((row) => ({ id: row.id, habitId: row.habit_id, name: row.name }));
}

export async function createTag(db: SQLiteDatabase, habitId: number, name: string) {
  const result = await db.runAsync(
    'INSERT INTO activity_tag (habit_id, name) VALUES (?, ?)',
    habitId,
    name.trim(),
  );
  notifyDbChanged();
  return result.lastInsertRowId;
}
