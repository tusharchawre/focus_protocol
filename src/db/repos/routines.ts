import type { SQLiteDatabase } from 'expo-sqlite';

import type { Routine, RoutineTrigger } from '@/habits/model';

import { notifyDbChanged } from '../events';

type RoutineRow = { id: number; name: string; sort_order: number; trigger: RoutineTrigger };

function toRoutine(row: RoutineRow): Routine {
  return { id: row.id, name: row.name, sortOrder: row.sort_order, trigger: row.trigger };
}

export async function listRoutines(db: SQLiteDatabase) {
  const rows = await db.getAllAsync<RoutineRow>('SELECT * FROM routine ORDER BY sort_order, id');
  return rows.map(toRoutine);
}

export async function createRoutine(
  db: SQLiteDatabase,
  name: string,
  trigger: RoutineTrigger = 'custom',
) {
  const next = await db.getFirstAsync<{ next: number }>(
    'SELECT COALESCE(MAX(sort_order), -1) + 1 AS next FROM routine',
  );
  const result = await db.runAsync(
    'INSERT INTO routine (name, sort_order, trigger) VALUES (?, ?, ?)',
    name.trim(),
    next?.next ?? 0,
    trigger,
  );
  notifyDbChanged('routines');
  return result.lastInsertRowId;
}

/** The built-in Wake-up / Night routine, created on first use. */
export async function ensureRoutine(db: SQLiteDatabase, trigger: 'wake_up' | 'night') {
  const existing = await db.getFirstAsync<RoutineRow>(
    'SELECT * FROM routine WHERE trigger = ? ORDER BY id LIMIT 1',
    trigger,
  );
  if (existing) return existing.id;
  return createRoutine(db, trigger === 'wake_up' ? 'Wake-up routine' : 'Night routine', trigger);
}
