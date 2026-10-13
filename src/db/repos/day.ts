import type { SQLiteDatabase } from 'expo-sqlite';

import type { HabitDayState } from '@/habits/model';
import { isDone, isScheduledOn, streakOf, targetOf, weekDoneCount } from '@/habits/progress';
import { dayConfig, type Settings } from '@/settings/model';
import { addDays, type Day } from '@/time';

import { listHabits } from './habits';

/** History window for streaks; matches the streak lookback. */
const HISTORY_DAYS = 400;

/** Last 7 days' totals, oldest first, ending with `day`. */
function recentDays(byDay: Map<Day, number>, day: Day) {
  return Array.from({ length: 7 }, (_, i) => {
    const d = addDays(day, i - 6);
    return { day: d, value: byDay.get(d) ?? 0 };
  });
}

/** Per-habit, per-day totals of habit_log (reversals cancel their logs). */
async function loadTotals(db: SQLiteDatabase, from: Day, to: Day) {
  const rows = await db.getAllAsync<{ habit_id: number; day: Day; total: number }>(
    `SELECT habit_id, day, SUM(value) AS total FROM habit_log
     WHERE day BETWEEN ? AND ? GROUP BY habit_id, day`,
    from,
    to,
  );
  const totals = new Map<number, Map<Day, number>>();
  for (const row of rows) {
    let byDay = totals.get(row.habit_id);
    if (!byDay) totals.set(row.habit_id, (byDay = new Map()));
    byDay.set(row.day, row.total);
  }
  return totals;
}

/** Latest non-undone log time per habit on `day`. */
async function loadLastLogTs(db: SQLiteDatabase, day: Day) {
  const rows = await db.getAllAsync<{ habit_id: number; ts: number }>(
    `SELECT l.habit_id, MAX(l.ts) AS ts FROM habit_log l
     WHERE l.day = ? AND l.reverts_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM habit_log r WHERE r.reverts_id = l.id)
     GROUP BY l.habit_id`,
    day,
  );
  return new Map(rows.map((row) => [row.habit_id, row.ts]));
}

/** Total logged for one habit on one day. */
export async function getDayValue(db: SQLiteDatabase, habitId: number, day: Day) {
  const row = await db.getFirstAsync<{ total: number | null }>(
    'SELECT SUM(value) AS total FROM habit_log WHERE habit_id = ? AND day = ?',
    habitId,
    day,
  );
  return row?.total ?? 0;
}

/** Habits due on `day` with completion, streak and weekly progress computed from logs. */
export async function getHabitsForDay(
  db: SQLiteDatabase,
  day: Day,
  settings: Settings,
): Promise<HabitDayState[]> {
  const { weekStartsOn } = settings;
  const [habits, totals, lastLogTs] = await Promise.all([
    listHabits(db, dayConfig(settings)),
    loadTotals(db, addDays(day, -HISTORY_DAYS), day),
    loadLastLogTs(db, day),
  ]);

  return habits
    .filter((habit) => habit.createdDay <= day && isScheduledOn(habit, day))
    .map((habit) => {
      const byDay = totals.get(habit.id) ?? new Map<Day, number>();
      const value = byDay.get(day) ?? 0;
      const weekly = habit.schedule.kind === 'weekly';
      return {
        ...habit,
        value,
        target: targetOf(habit),
        done: isDone(habit, value),
        missed: habit.type === 'avoid' && value <= -1,
        lastLogTs: lastLogTs.get(habit.id) ?? null,
        recent: recentDays(byDay, day),
        streak: weekly ? null : streakOf(habit, byDay, day, weekStartsOn),
        week:
          habit.schedule.kind === 'weekly'
            ? {
                done: weekDoneCount(habit, byDay, day, weekStartsOn),
                target: habit.schedule.timesPerWeek,
              }
            : null,
      };
    });
}
