import type { SQLiteDatabase } from 'expo-sqlite';

import type { Day } from '@/time';

import { notifyDbChanged } from '../events';
import { serial } from '../serial';

export type LogSource = 'tap' | 'auto' | 'session';

/**
 * Appends a log for `day` (the logical day from dayOf with the user's settings).
 * `value` is 1 for a check, minutes for timed, a count for count habits.
 */
export async function logHabit(
  db: SQLiteDatabase,
  habitId: number,
  day: Day,
  {
    value = 1,
    source = 'tap',
    ts = Date.now(),
  }: { value?: number; source?: LogSource; ts?: number } = {},
) {
  const result = await db.runAsync(
    'INSERT INTO habit_log (habit_id, day, value, source, ts) VALUES (?, ?, ?, ?, ?)',
    habitId,
    day,
    value,
    source,
    ts,
  );
  notifyDbChanged();
  return result.lastInsertRowId;
}

/**
 * Undoes a log by appending a reversal row; nothing is updated or deleted.
 * Returns false if the log doesn't exist, is itself a reversal, or was already undone.
 */
export async function undoLog(db: SQLiteDatabase, logId: number, ts = Date.now()) {
  const log = await db.getFirstAsync<{
    habit_id: number;
    day: Day;
    value: number;
    source: LogSource;
    reverts_id: number | null;
    reverted: number;
  }>(
    `SELECT l.habit_id, l.day, l.value, l.source, l.reverts_id,
       EXISTS (SELECT 1 FROM habit_log r WHERE r.reverts_id = l.id) AS reverted
     FROM habit_log l WHERE l.id = ?`,
    logId,
  );
  if (!log || log.reverts_id !== null || log.reverted) return false;

  await db.runAsync(
    'INSERT INTO habit_log (habit_id, day, value, source, ts, reverts_id) VALUES (?, ?, ?, ?, ?, ?)',
    log.habit_id,
    log.day,
    -log.value,
    log.source,
    ts,
    logId,
  );
  notifyDbChanged();
  return true;
}

/** Latest log for a habit on a day that is not a reversal and hasn't been undone. */
export async function latestUndoableLog(db: SQLiteDatabase, habitId: number, day: Day) {
  const row = await db.getFirstAsync<{ id: number }>(
    `SELECT l.id FROM habit_log l
     WHERE l.habit_id = ? AND l.day = ? AND l.reverts_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM habit_log r WHERE r.reverts_id = l.id)
     ORDER BY l.ts DESC, l.id DESC LIMIT 1`,
    habitId,
    day,
  );
  return row?.id ?? null;
}

/** Undoes the most recent log for a habit on a day. Returns the undone log's id, or null. */
export async function undoLatestLog(db: SQLiteDatabase, habitId: number, day: Day) {
  const logId = await latestUndoableLog(db, habitId, day);
  if (logId !== null) await undoLog(db, logId);
  return logId;
}

/**
 * Tap on a check habit that the screen showed as `done`: check it if it wasn't, otherwise
 * uncheck it. Decided against the database, not the screen, so a double tap on an unchecked
 * habit checks it once instead of logging it twice.
 */
export function toggleCheckHabit(db: SQLiteDatabase, habitId: number, day: Day, done: boolean) {
  return serial(async () => {
    const total = await dayTotal(db, habitId, day);
    if (!done) {
      if (total <= 0) await logHabit(db, habitId, day);
      return;
    }
    // Unchecking clears every log that day, so one tap always unchecks.
    let logId = await latestUndoableLog(db, habitId, day);
    while (logId !== null) {
      await undoLog(db, logId);
      logId = await latestUndoableLog(db, habitId, day);
    }
  });
}

async function dayTotal(db: SQLiteDatabase, habitId: number, day: Day) {
  const row = await db.getFirstAsync<{ total: number | null }>(
    'SELECT SUM(value) AS total FROM habit_log WHERE habit_id = ? AND day = ?',
    habitId,
    day,
  );
  return row?.total ?? 0;
}

export type AvoidOutcome = 'kept' | 'missed';

/**
 * Marks an avoid habit (protocol) kept (+1) or missed (−1) for a day, or clears it (null).
 * Earlier marks that day are undone first, so the day's total is always 1, −1 or 0.
 * Manual marks use source 'tap'; automatic tracking will write 'auto'.
 */
export function setAvoidOutcome(
  db: SQLiteDatabase,
  habitId: number,
  day: Day,
  outcome: AvoidOutcome | null,
  source: LogSource = 'tap',
) {
  return serial(async () => {
    let logId = await latestUndoableLog(db, habitId, day);
    while (logId !== null) {
      await undoLog(db, logId);
      logId = await latestUndoableLog(db, habitId, day);
    }
    if (outcome) await logHabit(db, habitId, day, { value: outcome === 'kept' ? 1 : -1, source });
  });
}

/**
 * Count sheet "Set total": appends whatever correction makes the day's total `total`, worked
 * out from the database at write time (not from the number the screen showed).
 */
export function setDayTotal(db: SQLiteDatabase, habitId: number, day: Day, total: number) {
  return serial(async () => {
    const delta = total - (await dayTotal(db, habitId, day));
    if (delta !== 0) await logHabit(db, habitId, day, { value: delta });
  });
}
