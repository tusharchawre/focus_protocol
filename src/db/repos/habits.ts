import type { SQLiteDatabase } from 'expo-sqlite';

import type { AutoCheck, Habit, HabitCategory, HabitType, Schedule } from '@/habits/model';
import { habitOn, type QuotaChange, quotaOn } from '@/habits/quota';
import { type Day, type DayConfig, dayOf } from '@/time';

import { notifyDbChanged } from '../events';

type HabitRow = {
  id: number;
  name: string;
  type: HabitType;
  category: HabitCategory;
  pillar: string | null;
  routine_id: number | null;
  sort_order: number;
  schedule_kind: 'days' | 'weekly';
  schedule_days: number;
  times_per_week: number | null;
  quota: number | null;
  when_then: string | null;
  unit: string | null;
  check_at: string | null;
  auto_check: AutoCheck | null;
  is_focus: number;
  archived: number;
  created_at: number;
};

export type HabitInput = {
  name: string;
  type: HabitType;
  category: HabitCategory;
  pillar?: string | null;
  routineId?: number | null;
  schedule: Schedule;
  quota?: number | null;
  whenThen?: string | null;
  unit?: string | null;
  checkAt?: string | null;
  autoCheck?: AutoCheck | null;
  isFocus?: boolean;
};

function toHabit(row: HabitRow, config: DayConfig): Habit {
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    category: row.category,
    pillar: row.pillar,
    routineId: row.routine_id,
    sortOrder: row.sort_order,
    schedule:
      row.schedule_kind === 'weekly'
        ? { kind: 'weekly', timesPerWeek: row.times_per_week ?? 1 }
        : { kind: 'days', days: row.schedule_days },
    quota: row.quota,
    whenThen: row.when_then,
    unit: row.unit,
    checkAt: row.check_at,
    autoCheck: row.auto_check,
    isFocus: row.is_focus === 1,
    archived: row.archived === 1,
    createdDay: dayOf(row.created_at, config),
  };
}

function scheduleColumns(schedule: Schedule) {
  return schedule.kind === 'weekly'
    ? { kind: 'weekly', days: 0b1111111, timesPerWeek: schedule.timesPerWeek }
    : { kind: 'days', days: schedule.days, timesPerWeek: null };
}

/**
 * Habits with the quota in force on `quotaDay` (default today); `quotaDay: null` gives the quota
 * each was created with, for code that resolves quotas per day itself (the weekly review).
 */
export async function listHabits(
  db: SQLiteDatabase,
  config: DayConfig,
  { includeArchived = false, quotaDay }: { includeArchived?: boolean; quotaDay?: Day | null } = {},
) {
  const [rows, changes] = await Promise.all([
    db.getAllAsync<HabitRow>(
      `SELECT * FROM habit ${includeArchived ? '' : 'WHERE archived = 0'} ORDER BY sort_order, id`,
    ),
    quotaDay === null ? Promise.resolve([]) : loadQuotaChanges(db),
  ]);
  const day = quotaDay ?? dayOf(Date.now(), config);
  return rows.map((row) => habitOn(toHabit(row, config), changes, day));
}

export async function getHabit(db: SQLiteDatabase, id: number, config: DayConfig) {
  const [row, changes] = await Promise.all([
    db.getFirstAsync<HabitRow>('SELECT * FROM habit WHERE id = ?', id),
    loadQuotaChanges(db, id),
  ]);
  return row ? habitOn(toHabit(row, config), changes, dayOf(Date.now(), config)) : null;
}

/** Quota changes (all habits, or one), oldest first. */
export async function loadQuotaChanges(db: SQLiteDatabase, habitId?: number) {
  const rows = await db.getAllAsync<{
    id: number;
    habit_id: number;
    from_day: Day;
    quota: number | null;
  }>(
    `SELECT id, habit_id, from_day, quota FROM habit_quota_change
     ${habitId === undefined ? '' : 'WHERE habit_id = ?'} ORDER BY id`,
    ...(habitId === undefined ? [] : [habitId]),
  );
  return rows.map((r): QuotaChange => ({
    id: r.id,
    habitId: r.habit_id,
    fromDay: r.from_day,
    quota: r.quota,
  }));
}

/** A new quota from `fromDay` on (append-only; earlier days keep theirs). */
export async function setQuotaFrom(
  db: SQLiteDatabase,
  habitId: number,
  fromDay: Day,
  quota: number | null,
  ts = Date.now(),
) {
  await db.runAsync(
    'INSERT INTO habit_quota_change (habit_id, from_day, quota, ts) VALUES (?, ?, ?, ?)',
    habitId,
    fromDay,
    quota,
    ts,
  );
  notifyDbChanged('habits');
}

/** New habits go to the end of their routine (or of the loose habits). */
export async function createHabit(db: SQLiteDatabase, input: HabitInput, createdAt = Date.now()) {
  const routineId = input.routineId ?? null;
  const next = await db.getFirstAsync<{ next: number }>(
    'SELECT COALESCE(MAX(sort_order), -1) + 1 AS next FROM habit WHERE routine_id IS ?',
    routineId,
  );
  const schedule = scheduleColumns(input.schedule);
  const result = await db.runAsync(
    `INSERT INTO habit
      (name, type, category, pillar, routine_id, sort_order, schedule_kind, schedule_days,
       times_per_week, quota, when_then, unit, check_at, auto_check, is_focus, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    input.name.trim(),
    input.type,
    input.category,
    input.pillar ?? null,
    routineId,
    next?.next ?? 0,
    schedule.kind,
    schedule.days,
    schedule.timesPerWeek,
    input.quota ?? null,
    input.whenThen?.trim() || null,
    input.unit?.trim() || null,
    input.checkAt ?? null,
    input.autoCheck ?? null,
    input.isFocus ? 1 : 0,
    createdAt,
  );
  notifyDbChanged('habits');
  return result.lastInsertRowId;
}

/**
 * Saves an edit. A new quota applies from `day` (today) on, written as a quota change, so the
 * days before keep the quota they were judged by.
 */
export async function updateHabit(db: SQLiteDatabase, id: number, input: HabitInput, day: Day) {
  const schedule = scheduleColumns(input.schedule);
  const [stored, changes] = await Promise.all([
    db.getFirstAsync<{ quota: number | null }>('SELECT quota FROM habit WHERE id = ?', id),
    loadQuotaChanges(db, id),
  ]);
  const quota = input.quota ?? null;
  const current = stored ? quotaOn({ id, quota: stored.quota }, changes, day) : quota;
  await db.withExclusiveTransactionAsync(async (tx) => {
    await tx.runAsync(
      `UPDATE habit SET name = ?, type = ?, category = ?, pillar = ?, routine_id = ?,
         schedule_kind = ?, schedule_days = ?, times_per_week = ?, when_then = ?,
         unit = ?, check_at = ?, auto_check = ?, is_focus = ?
       WHERE id = ?`,
      input.name.trim(),
      input.type,
      input.category,
      input.pillar ?? null,
      input.routineId ?? null,
      schedule.kind,
      schedule.days,
      schedule.timesPerWeek,
      input.whenThen?.trim() || null,
      input.unit?.trim() || null,
      input.checkAt ?? null,
      input.autoCheck ?? null,
      input.isFocus ? 1 : 0,
      id,
    );
    if (quota !== current) {
      await tx.runAsync(
        'INSERT INTO habit_quota_change (habit_id, from_day, quota, ts) VALUES (?, ?, ?, ?)',
        id,
        day,
        quota,
        Date.now(),
      );
    }
  });
  notifyDbChanged('habits');
}

/** Habits are archived, not deleted: their logs are append-only history. */
export async function archiveHabit(db: SQLiteDatabase, id: number, archived = true) {
  await db.runAsync('UPDATE habit SET archived = ? WHERE id = ?', archived ? 1 : 0, id);
  notifyDbChanged('habits');
}

/** New order for some habits (e.g. one group in Manage habits): sort_order follows the array. */
export async function reorderHabits(db: SQLiteDatabase, ids: number[]) {
  await db.withExclusiveTransactionAsync(async (tx) => {
    for (const [index, id] of ids.entries()) {
      await tx.runAsync('UPDATE habit SET sort_order = ? WHERE id = ?', index, id);
    }
  });
  notifyDbChanged('habits');
}

/** Logs that still count (not undone, not reversals): what "Delete permanently" would remove. */
export async function countHabitLogs(db: SQLiteDatabase, id: number) {
  const row = await db.getFirstAsync<{ n: number }>(
    `SELECT COUNT(*) AS n FROM habit_log l
     WHERE l.habit_id = ? AND l.reverts_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM habit_log r WHERE r.reverts_id = l.id)`,
    id,
  );
  return row?.n ?? 0;
}

/**
 * The only place logs are removed: deletes the habit with its logs, sessions and tags in one
 * transaction, via the allow_log_delete exception to the append-only trigger.
 */
export async function deleteHabitPermanently(db: SQLiteDatabase, id: number) {
  await db.withExclusiveTransactionAsync(async (tx) => {
    await tx.runAsync('INSERT OR IGNORE INTO allow_log_delete (habit_id) VALUES (?)', id);
    await tx.runAsync('DELETE FROM habit_log WHERE habit_id = ?', id);
    await tx.runAsync('DELETE FROM allow_log_delete WHERE habit_id = ?', id);
    await tx.runAsync('DELETE FROM session WHERE habit_id = ?', id);
    await tx.runAsync('DELETE FROM activity_tag WHERE habit_id = ?', id);
    await tx.runAsync('DELETE FROM habit WHERE id = ?', id);
  });
  notifyDbChanged('habits');
}

/**
 * The habit focus minutes go to: the first habit marked as focus, or a new timed "Focus"
 * habit (Growth, 3 hours a day) when there is none yet.
 */
export async function ensureFocusHabit(db: SQLiteDatabase) {
  const row = await db.getFirstAsync<{ id: number }>(
    'SELECT id FROM habit WHERE is_focus = 1 AND archived = 0 ORDER BY sort_order, id LIMIT 1',
  );
  if (row) return row.id;
  return createHabit(db, {
    name: 'Focus',
    type: 'timed',
    category: 'growth',
    quota: 180,
    isFocus: true,
    schedule: { kind: 'days', days: 0b1111111 },
  });
}
