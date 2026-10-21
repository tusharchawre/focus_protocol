import type { SQLiteDatabase } from 'expo-sqlite';

import type { HabitDayState } from '@/habits/model';
import {
  isDone,
  isScheduledOn,
  pausedDays,
  streakOf,
  targetOf,
  weekDoneCount,
} from '@/habits/progress';
import { dayConfig, type Settings } from '@/settings/model';
import { confirmedFocus, type DayType, dayTypeOf, decisionsInForce } from '@/tracking/focus';
import { addDays, type Day } from '@/time';

import { loadConfirmations, loadDayMarks } from './answers';
import { listHabits } from './habits';
import { listFocusSessions } from './sessions';

/** History window for streaks; matches the streak lookback. */
const HISTORY_DAYS = 400;

/**
 * Per-habit, per-day totals in [from, to], with confirmed focus added to the focus habit (the
 * same minutes a session would log), as quotas and streaks read them.
 */
export async function loadHabitTotals(db: SQLiteDatabase, from: Day, to: Day) {
  const [focusHabit, totals, confirmed] = await Promise.all([
    db.getFirstAsync<{ id: number }>(
      'SELECT id FROM habit WHERE is_focus = 1 AND archived = 0 ORDER BY sort_order, id LIMIT 1',
    ),
    loadTotals(db, from, to),
    loadConfirmedMinutes(db, from, to, Date.now()),
  ]);
  if (focusHabit && confirmed.size > 0) {
    const byDay = new Map(totals.get(focusHabit.id) ?? []);
    for (const [d, minutes] of confirmed) byDay.set(d, (byDay.get(d) ?? 0) + minutes);
    totals.set(focusHabit.id, byDay);
  }
  return totals;
}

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

/**
 * Minutes from answered Unconfirmed windows per day (the same confirmed focus the Timeline and
 * stats read), for the focus habit's quota and streak.
 */
async function loadConfirmedMinutes(db: SQLiteDatabase, from: Day, to: Day, now: number) {
  const answers = decisionsInForce(await loadConfirmations(db, from, to)).filter(
    (c) => c.decision !== 'not',
  );
  const byDay = new Map<Day, number>();
  if (answers.length === 0) return byDay;
  const sessions = await listFocusSessions(
    db,
    Math.min(...answers.map((a) => a.start)),
    Math.max(...answers.map((a) => a.end)),
    now,
  );
  for (const answer of answers) {
    const minutes = confirmedFocus([answer], sessions).reduce((sum, f) => sum + f.minutes, 0);
    byDay.set(answer.day, (byDay.get(answer.day) ?? 0) + minutes);
  }
  return byDay;
}

/**
 * Sick days and days off in [from, to], by day. Which habits each one pauses (streaks pass over,
 * quotas paused) is pausedOn's call: a sick day all of them, a day off only the work ones.
 */
export async function loadMarkedDays(db: SQLiteDatabase, from: Day, to: Day) {
  const marks = await loadDayMarks(db, from, to);
  const types = new Map<Day, DayType>();
  for (const day of new Set(marks.map((m) => m.day))) {
    const type = dayTypeOf(marks, day);
    if (type !== 'normal') types.set(day, type);
  }
  return types;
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
  const from = addDays(day, -HISTORY_DAYS);
  const [habits, totals, lastLogTs, marked] = await Promise.all([
    listHabits(db, dayConfig(settings), { quotaDay: day }),
    loadHabitTotals(db, from, day),
    loadLastLogTs(db, day),
    loadMarkedDays(db, from, day),
  ]);

  return habits
    .filter((habit) => habit.createdDay <= day && isScheduledOn(habit, day))
    .map((habit) => {
      const byDay = totals.get(habit.id) ?? new Map<Day, number>();
      const value = byDay.get(day) ?? 0;
      const weekly = habit.schedule.kind === 'weekly';
      const paused = pausedDays(habit, marked);
      return {
        ...habit,
        value,
        target: targetOf(habit),
        done: isDone(habit, value),
        missed: habit.type === 'avoid' && value <= -1,
        paused: paused.has(day),
        lastLogTs: lastLogTs.get(habit.id) ?? null,
        recent: recentDays(byDay, day),
        streak: weekly ? null : streakOf(habit, byDay, day, weekStartsOn, paused),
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
