import type { SQLiteDatabase } from 'expo-sqlite';

import type { Confirmation, DayMark, DayType, Decision } from '@/tracking/focus';
import type { Interval } from '@/tracking/derive';
import type { Day } from '@/time';

import { notifyDbChanged } from '../events';

// Answers to Unconfirmed windows (focus_confirmation) and day types (day_mark). Both are
// append-only: Undo appends a row reversing an earlier one; nothing is updated or deleted.

type ConfirmationRow = {
  id: number;
  day: Day;
  window_start: number;
  window_end: number;
  decision: Decision;
  minutes: number | null;
  created_at: number;
  reverses_id: number | null;
};

const toConfirmation = (row: ConfirmationRow): Confirmation => ({
  id: row.id,
  day: row.day,
  start: row.window_start,
  end: row.window_end,
  decision: row.decision,
  minutes: row.minutes,
  createdAt: row.created_at,
  reversesId: row.reverses_id,
});

/** Every answer row (reversals too) for days in [from, to]. */
export async function loadConfirmations(db: SQLiteDatabase, from: Day, to: Day) {
  const rows = await db.getAllAsync<ConfirmationRow>(
    'SELECT * FROM focus_confirmation WHERE day BETWEEN ? AND ? ORDER BY id',
    from,
    to,
  );
  return rows.map(toConfirmation);
}

/**
 * Answers a window: the whole of it was focus, `minutes` of it (from its start), or not.
 * `notify: false` leaves telling the screens to the caller (to batch quick answers).
 */
export async function confirmWindow(
  db: SQLiteDatabase,
  {
    day,
    window,
    decision,
    minutes = null,
    now = Date.now(),
    notify = true,
  }: {
    day: Day;
    window: Interval;
    decision: Decision;
    minutes?: number | null;
    now?: number;
    notify?: boolean;
  },
) {
  const result = await db.runAsync(
    `INSERT INTO focus_confirmation (day, window_start, window_end, decision, minutes, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    day,
    window.start,
    window.end,
    decision,
    decision === 'partial' ? minutes : null,
    now,
  );
  if (notify) notifyDbChanged('answers');
  return result.lastInsertRowId;
}

/** Undoes an answer by appending its reversal; the window is Unconfirmed again. */
export async function undoConfirmation(
  db: SQLiteDatabase,
  id: number,
  { now = Date.now(), notify = true }: { now?: number; notify?: boolean } = {},
) {
  await db.runAsync(
    `INSERT OR IGNORE INTO focus_confirmation
       (day, window_start, window_end, decision, minutes, created_at, reverses_id)
     SELECT day, window_start, window_end, decision, minutes, ?, id
     FROM focus_confirmation WHERE id = ? AND reverses_id IS NULL`,
    now,
    id,
  );
  if (notify) notifyDbChanged('answers');
}

type MarkRow = {
  id: number;
  day: Day;
  type: DayType;
  created_at: number;
  reverses_id: number | null;
};

/** Every day mark row (reversals too) for days in [from, to]. */
export async function loadDayMarks(db: SQLiteDatabase, from: Day, to: Day): Promise<DayMark[]> {
  const rows = await db.getAllAsync<MarkRow>(
    'SELECT * FROM day_mark WHERE day BETWEEN ? AND ? ORDER BY id',
    from,
    to,
  );
  return rows.map((row) => ({
    id: row.id,
    day: row.day,
    type: row.type,
    createdAt: row.created_at,
    reversesId: row.reverses_id,
  }));
}

/** Marks a day sick, leave, rest or back to normal. Returns the new row's id (for Undo). */
export async function markDay(db: SQLiteDatabase, day: Day, type: DayType, now = Date.now()) {
  const result = await db.runAsync(
    'INSERT INTO day_mark (day, type, created_at) VALUES (?, ?, ?)',
    day,
    type,
    now,
  );
  notifyDbChanged('answers');
  return result.lastInsertRowId;
}

/** Undoes a day mark by appending its reversal; the mark before it holds again. */
export async function undoDayMark(db: SQLiteDatabase, id: number, now = Date.now()) {
  await db.runAsync(
    `INSERT OR IGNORE INTO day_mark (day, type, created_at, reverses_id)
     SELECT day, type, ?, id FROM day_mark WHERE id = ? AND reverses_id IS NULL`,
    now,
    id,
  );
  notifyDbChanged('answers');
}
