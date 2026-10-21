// The weekly review: one row per habit, the week's total so far against the week's target.
// Pure, over per-day habit totals, so it can be tested.

import { isDone, isScheduledOn, pausedOn } from '@/habits/progress';
import type { Habit } from '@/habits/model';
import { habitOn, type QuotaChange, quotaOn } from '@/habits/quota';
import { addDays, type Day, weekStart, type WeekStartsOn } from '@/time';
import type { DayType } from '@/tracking/focus';

export type HabitWeekInput = {
  /** Habits with the quota they were created with; per-day quotas come from `changes`. */
  habits: Habit[];
  changes: readonly QuotaChange[];
  /** Per habit, per day: the sum of its logs (focus confirmations included for the focus habit). */
  totals: ReadonlyMap<number, ReadonlyMap<Day, number>>;
  /** Sick days and days off: the habits they pause (see pausedOn) are left out those days. */
  marked: ReadonlyMap<Day, DayType>;
  today: Day;
  weekStartsOn: WeekStartsOn;
};

export const weekDays = (start: Day) => Array.from({ length: 7 }, (_, i) => addDays(start, i));

/** The week the first habit was made in: the earliest week to browse to. */
export function firstWeek(input: Pick<HabitWeekInput, 'habits' | 'weekStartsOn'>): Day | null {
  const first = input.habits.reduce<Day | null>(
    (min, h) => (min === null || h.createdDay < min ? h.createdDay : min),
    null,
  );
  return first ? weekStart(first, input.weekStartsOn) : null;
}

/**
 * The weeks the review can show: from the first habit's week to this week. It opens on this
 * week, so far. (It used to open on last week until the week's last day, and never went past
 * it: from a habit made one week, the next week showed week 1 until its Sunday.)
 */
export function reviewWeeks(input: Pick<HabitWeekInput, 'habits' | 'weekStartsOn' | 'today'>): {
  first: Day;
  latest: Day;
} {
  const latest = weekStart(input.today, input.weekStartsOn);
  const first = firstWeek(input);
  return { first: first && first < latest ? first : latest, latest };
}

/** The week to show: the one picked if it's in range, else this week. */
export function shownWeek(range: { first: Day; latest: Day }, picked: Day | null): Day {
  return picked && picked >= range.first && picked <= range.latest ? picked : range.latest;
}

/**
 * One day in a row's 7-dot strip: done, partial (some but not the day's quota), missed (a
 * scheduled day gone by with nothing), paused (sick day, or a work habit on a day off), or open
 * (to come, today so far, before the habit existed, or a day it isn't asked for).
 */
export type DayDot = 'done' | 'partial' | 'missed' | 'paused' | 'open';

export type WeekRow = {
  habit: Habit;
  /** Mon–Sun (the week's order). */
  days: DayDot[];
  /** Done so far this week (to today): minutes (timed), count (count) or days done (check). */
  total: number;
  /** What the week adds up to: its quotas over the scheduled days, paused days left out. */
  target: number;
};

const valueOn = (input: HabitWeekInput, habit: Habit, day: Day) =>
  input.totals.get(habit.id)?.get(day) ?? 0;

/** Whether the habit counts that day: made by then and not paused by a sick day or a day off. */
const liveOn = (input: HabitWeekInput, habit: Habit, day: Day) =>
  day >= habit.createdDay && !pausedOn(input.marked.get(day), habit);

function dotOn(input: HabitWeekInput, habit: Habit, day: Day): DayDot {
  if (day > input.today || day < habit.createdDay) return 'open';
  if (pausedOn(input.marked.get(day), habit)) return 'paused';
  const value = valueOn(input, habit, day);
  if (value > 0 && isDone(habitOn(habit, input.changes, day), value)) return 'done';
  if (value > 0) return 'partial';
  // A weekly habit isn't asked for on any one day; today isn't over.
  return habit.schedule.kind === 'days' && isScheduledOn(habit, day) && day < input.today
    ? 'missed'
    : 'open';
}

/**
 * One row per growth habit for the week starting `start` (maintenance and routines are Today's;
 * protocols are kept or missed, not totalled). A habit with nothing to do that week (made
 * later, nothing scheduled) has no row.
 */
export function weekRows(input: HabitWeekInput, start: Day): WeekRow[] {
  const days = weekDays(start);
  const soFar = days.filter((d) => d <= input.today);
  return input.habits
    .filter((h) => !h.archived && h.type !== 'avoid' && h.category === 'growth')
    .map((habit) => {
      const live = days.filter((d) => liveOn(input, habit, d));
      const liveSoFar = soFar.filter((d) => liveOn(input, habit, d));
      const weekly = habit.schedule.kind === 'weekly' ? habit.schedule.timesPerWeek : null;
      if (habit.type === 'check') {
        const total = liveSoFar.filter((d) =>
          isDone(habitOn(habit, input.changes, d), valueOn(input, habit, d)),
        ).length;
        const scheduled = live.filter((d) => isScheduledOn(habit, d)).length;
        return {
          habit,
          days: days.map((d) => dotOn(input, habit, d)),
          total,
          target: weekly !== null ? Math.min(weekly, live.length) : scheduled,
        };
      }
      const total = liveSoFar.reduce((sum, d) => sum + Math.max(0, valueOn(input, habit, d)), 0);
      const target =
        weekly !== null
          ? live.length > 0
            ? weekly * (quotaOn(habit, input.changes, days[6]) ?? 1)
            : 0
          : live
              .filter((d) => isScheduledOn(habit, d))
              .reduce((sum, d) => sum + (quotaOn(habit, input.changes, d) ?? 1), 0);
      return { habit, days: days.map((d) => dotOn(input, habit, d)), total, target };
    })
    .filter((row) => row.target > 0);
}
