// Completion, streaks and weekly counts. Pure TS so `bun test` can run it.
// Inputs are per-day totals from habit_log; nothing here is stored.

import { addDays, type Day, weekdayOf, weekStart, type WeekStartsOn } from '../time';
import type { Habit } from './model';

/** Per-day sum of log values for one habit. */
export type DayTotals = ReadonlyMap<Day, number>;

/** How far back a streak is walked. */
const MAX_STREAK_LOOKBACK = 400;

export function targetOf(habit: Pick<Habit, 'type' | 'quota'>): number {
  if (habit.type === 'timed' || habit.type === 'count') return Math.max(habit.quota ?? 1, 1);
  return 1;
}

export function isDone(habit: Pick<Habit, 'type' | 'quota'>, value: number): boolean {
  return value >= targetOf(habit);
}

export function isScheduledOn(habit: Pick<Habit, 'schedule'>, day: Day): boolean {
  if (habit.schedule.kind === 'weekly') return true;
  return (habit.schedule.days & (1 << weekdayOf(day))) !== 0;
}

/**
 * Consecutive scheduled days done, ending today (or yesterday if today isn't done yet).
 * Freeze day: one missed scheduled day per week doesn't break the streak. `skipped` days (sick,
 * leave, rest) are passed over: missing one neither breaks the streak nor uses the freeze, and
 * doing the habit anyway still counts.
 */
export function streakOf(
  habit: Pick<Habit, 'type' | 'quota' | 'schedule' | 'createdDay'>,
  totals: DayTotals,
  today: Day,
  weekStartsOn: WeekStartsOn,
  skipped: ReadonlySet<Day> = new Set(),
): number {
  const doneOn = (day: Day) => isDone(habit, totals.get(day) ?? 0);
  const frozenWeeks = new Set<Day>();
  let streak = 0;
  let day = doneOn(today) ? today : addDays(today, -1);

  for (let i = 0; i < MAX_STREAK_LOOKBACK && day >= habit.createdDay; i++, day = addDays(day, -1)) {
    if (!isScheduledOn(habit, day)) continue;
    if (doneOn(day)) {
      streak++;
      continue;
    }
    if (skipped.has(day)) continue;
    const week = weekStart(day, weekStartsOn);
    if (frozenWeeks.has(week)) break;
    frozenWeeks.add(week);
  }
  return streak;
}

/** Days done so far this week for an "X times a week" habit. */
export function weekDoneCount(
  habit: Pick<Habit, 'type' | 'quota'>,
  totals: DayTotals,
  today: Day,
  weekStartsOn: WeekStartsOn,
): number {
  let count = 0;
  for (let day = weekStart(today, weekStartsOn); day <= today; day = addDays(day, 1)) {
    if (isDone(habit, totals.get(day) ?? 0)) count++;
  }
  return count;
}
