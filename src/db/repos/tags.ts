import type { SQLiteDatabase } from 'expo-sqlite';

import { notifyDbChanged } from '../events';
import { serial } from '../serial';

export type ActivityTag = { id: number; habitId: number; name: string };

export async function listTags(db: SQLiteDatabase, habitId: number): Promise<ActivityTag[]> {
  const rows = await db.getAllAsync<{ id: number; habit_id: number; name: string }>(
    'SELECT * FROM activity_tag WHERE habit_id = ? ORDER BY id',
    habitId,
  );
  return rows.map((row) => ({ id: row.id, habitId: row.habit_id, name: row.name }));
}

/**
 * Adds a tag to an activity, or returns the existing one with the same name (any case), so
 * the same tag can never appear twice.
 */
export function createTag(db: SQLiteDatabase, habitId: number, name: string) {
  return serial(async () => {
    const trimmed = name.trim();
    const existing = await db.getFirstAsync<{ id: number }>(
      'SELECT id FROM activity_tag WHERE habit_id = ? AND name = ? COLLATE NOCASE',
      habitId,
      trimmed,
    );
    if (existing) return existing.id;
    const result = await db.runAsync(
      'INSERT INTO activity_tag (habit_id, name) VALUES (?, ?)',
      habitId,
      trimmed,
    );
    notifyDbChanged('tags');
    return result.lastInsertRowId;
  });
}
