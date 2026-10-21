// The weekly review: success rate, the week's stats against last week, and one rule-based
// change. Pure, over habit totals and per-day tracking stats, so it can be tested.

import { isDone, isScheduledOn, pausedOn } from '@/habits/progress';
import type { AutoCheck, Habit } from '@/habits/model';
import { habitOn, type QuotaChange, quotaOn } from '@/habits/quota';
import { addDays, type Day, formatDayLabel, weekStart, type WeekStartsOn } from '@/time';
import type { DayType } from '@/tracking/focus';
import type { DayStats } from '@/tracking/report';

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

/** What the success rate judges: growth quotas and protocols. */
const judged = (h: Habit) => !h.archived && (h.type === 'avoid' || h.category === 'growth');

const valueOn = (input: HabitWeekInput, habit: Habit, day: Day) =>
  input.totals.get(habit.id)?.get(day) ?? 0;

/** Whether the habit counts that day: not paused by a sick day or a day off. */
const liveOn = (input: HabitWeekInput, habit: Habit, day: Day) =>
  day >= habit.createdDay && !pausedOn(input.marked.get(day), habit);

const doneOn = (input: HabitWeekInput, habit: Habit, day: Day) =>
  isDone(habitOn(habit, input.changes, day), valueOn(input, habit, day));

export type Kept = { kept: number; scheduled: number };

/**
 * Scheduled and kept for one habit in the week starting `start`. Days after today aren't judged
 * yet, and today only once it's kept (an unfinished day never counts against). A weekly habit
 * ("3 times a week") is judged on its count once the week is over; until then only what's done.
 */
export function habitKept(input: HabitWeekInput, habit: Habit, start: Day): Kept {
  const days = weekDays(start).filter((d) => d <= input.today && liveOn(input, habit, d));
  if (habit.schedule.kind === 'weekly') {
    const done = days.filter((d) => doneOn(input, habit, d)).length;
    const over = addDays(start, 6) < input.today;
    const target = Math.min(habit.schedule.timesPerWeek, days.length);
    const kept = Math.min(done, target);
    return { kept, scheduled: over ? target : kept };
  }
  let kept = 0;
  let scheduled = 0;
  for (const day of days) {
    if (!isScheduledOn(habit, day)) continue;
    const done = doneOn(input, habit, day);
    if (day === input.today && !done) continue;
    scheduled++;
    if (done) kept++;
  }
  return { kept, scheduled };
}

/** The week's system success rate: growth quotas and protocols kept, of those scheduled. */
export function weekKept(input: HabitWeekInput, start: Day): Kept & { rate: number | null } {
  let kept = 0;
  let scheduled = 0;
  for (const habit of input.habits.filter(judged)) {
    const k = habitKept(input, habit, start);
    kept += k.kept;
    scheduled += k.scheduled;
  }
  return { kept, scheduled, rate: scheduled > 0 ? kept / scheduled : null };
}

/** The week the first habit was made in: week 1. */
export function firstWeek(input: HabitWeekInput): Day | null {
  const first = input.habits.reduce<Day | null>(
    (min, h) => (min === null || h.createdDay < min ? h.createdDay : min),
    null,
  );
  return first ? weekStart(first, input.weekStartsOn) : null;
}

/** Week number, counting the first habit's week as 1. */
export function weekNumber(input: HabitWeekInput, start: Day): number {
  const first = firstWeek(input) ?? start;
  return Math.round((Date.parse(start) - Date.parse(first)) / (7 * 86_400_000)) + 1;
}

/** Success rate per week from week 1 to the week starting `last` (weeks with nothing are null). */
export function successSeries(input: HabitWeekInput, last: Day) {
  const first = firstWeek(input);
  if (!first) return [];
  const series: { start: Day; rate: number | null }[] = [];
  for (let start = first; start <= last; start = addDays(start, 7)) {
    series.push({ start, rate: weekKept(input, start).rate });
  }
  return series;
}

export type QuotaTotal = {
  habit: Habit;
  /** Minutes (timed) or count logged this week. */
  total: number;
  /** What the week's quota adds up to (days it was paused left out). */
  target: number;
  /** Scheduled days, and those that met the day's quota (daily habits). */
  kept: Kept;
  /** The quota in force at the week's end (or today, mid-week). */
  quota: number | null;
};

/** Timed and count growth habits: the week's total against its quota. */
export function quotaTotals(input: HabitWeekInput, start: Day): QuotaTotal[] {
  const days = weekDays(start);
  return (
    input.habits
      .filter(
        (h) => !h.archived && h.category === 'growth' && (h.type === 'timed' || h.type === 'count'),
      )
      .map((habit) => {
        const live = days.filter((d) => liveOn(input, habit, d));
        const total = live.reduce((sum, d) => sum + Math.max(0, valueOn(input, habit, d)), 0);
        const target =
          habit.schedule.kind === 'weekly'
            ? habit.schedule.timesPerWeek * (quotaOn(habit, input.changes, days[6]) ?? 1)
            : live
                .filter((d) => isScheduledOn(habit, d))
                .reduce((sum, d) => sum + (quotaOn(habit, input.changes, d) ?? 1), 0);
        const last = days[6] < input.today ? days[6] : input.today;
        return {
          habit,
          total,
          target,
          kept: habitKept(input, habit, start),
          quota: quotaOn(habit, input.changes, last),
        };
      })
      // Not there that week (made later) or nothing scheduled: no "0m/0m" card.
      .filter((q) => q.target > 0)
  );
}

/** Kept of scheduled for the protocols with this auto-check (e.g. "Phone off by 04:00"). */
export function protocolKept(input: HabitWeekInput, start: Day, autoCheck: AutoCheck): Kept | null {
  const habits = input.habits.filter((h) => !h.archived && h.autoCheck === autoCheck);
  if (habits.length === 0) return null;
  return habits.reduce(
    (sum, h) => {
      const k = habitKept(input, h, start);
      return { kept: sum.kept + k.kept, scheduled: sum.scheduled + k.scheduled };
    },
    { kept: 0, scheduled: 0 },
  );
}

// ─── Tracking ────────────────────────────────────────────────────────────────

export type TrackingWeek = {
  earned: number;
  slips: number;
  /** Mean minutes from waking to the first Junk (normal days that had one). */
  firstJunkAfterWake: number | null;
  /** Focus and Junk minutes, every day (a sick day's Junk still happened). */
  focus: number;
  junk: number;
  /** The app most Slips opened with. */
  topTrigger: string | null;
  days: number;
};

export function trackingWeek(stats: DayStats[]): TrackingWeek {
  const normal = stats.filter((s) => s.dayType === 'normal' && s.hasData);
  const slips = normal.filter((s) => s.chill.status === 'slip');
  const gaps = normal.map((s) => s.firstJunkAfterWake).filter((m) => m !== null);
  return {
    earned: normal.filter((s) => s.chill.status === 'earned').length,
    slips: slips.length,
    firstJunkAfterWake:
      gaps.length > 0 ? Math.round(gaps.reduce((a, b) => a + b, 0) / gaps.length) : null,
    focus: stats.reduce((sum, s) => sum + s.focus, 0),
    junk: stats.reduce((sum, s) => sum + s.junk, 0),
    topTrigger: mostCommon(slips.map((s) => s.firstJunk?.app ?? null)),
    days: stats.filter((s) => s.hasData).length,
  };
}

/** The most common value (ties: the one seen first), or null. */
export function mostCommon(values: (string | null)[]): string | null {
  const counts = new Map<string, number>();
  for (const v of values) if (v !== null) counts.set(v, (counts.get(v) ?? 0) + 1);
  let best: string | null = null;
  // Map keeps first-seen order, so a tie goes to the earlier value.
  for (const [v, n] of counts) if (best === null || n > counts.get(best)!) best = v;
  return best;
}

// ─── Reasons and the one change ──────────────────────────────────────────────

/** Phone-on check reasons and recovery causes, as one vocabulary. */
const REASONS: Record<string, { label: string; rule: string | null }> = {
  groggy: { label: 'Groggy', rule: 'Wake-up routine before the phone' },
  habit: { label: 'Habit', rule: 'Phone charges outside the bedroom' },
  bored: { label: 'Bored', rule: '10m session before any Junk when bored' },
  real: { label: 'Real need', rule: null },
  'phone in bed': { label: 'Phone in bed', rule: 'Phone charges outside the bedroom' },
  'late night': { label: 'Late night', rule: 'Phone off by 01:00' },
  stress: { label: 'Stress', rule: 'Walk before the phone when stressed' },
  notification: { label: 'Notification', rule: 'Notifications off until work is done' },
};

export const reasonKey = (reason: string) => reason.trim().toLowerCase();
export const reasonLabel = (key: string) => REASONS[key]?.label ?? key;

export type OneChange =
  | {
      kind: 'quota';
      habitId: number;
      from: number;
      to: number;
      /** The evidence, a caps stat line: "READING · KEPT 2 OF 6 DAYS". */
      why: string;
      /** The change itself: "Reading 30m → 20m". */
      text: string;
      /** The Rule written on Apply. */
      rule: string;
    }
  | { kind: 'rule'; why: string; text: string; rule: string };

const fmtQuota = (habit: Habit, quota: number) =>
  habit.type === 'timed' ? `${quota}m` : `${quota}${habit.unit ? ` ${habit.unit}` : ''}`;

/** A third less, to the nearest 5 minutes (timed) or one less (count); never below the floor. */
export function lowerQuota(habit: Habit, quota: number): number {
  if (habit.type === 'timed') return Math.max(5, Math.round((quota * 2) / 3 / 5) * 5);
  return Math.max(1, quota - 1);
}

/**
 * One change for next week, by rule (the local model's suggestion is v3):
 * 1. A daily quota kept on under half its days (3 or more scheduled) → a smaller quota.
 * 2. Otherwise, 2 or more Slips → the rule for the week's top reason.
 * 3. Otherwise, 2 or more Slips → keep the top trigger app until after the first focus block.
 * 4. Otherwise nothing: the week held.
 */
export function oneChange({
  quotas,
  tracking,
  topReason,
  appLabel,
  nextWeek,
}: {
  quotas: QuotaTotal[];
  tracking: TrackingWeek;
  topReason: string | null;
  appLabel: (app: string) => string;
  /** Next week's first day, for the Rule's wording. */
  nextWeek: Day;
}): OneChange | null {
  const struggling = quotas
    .filter(
      (q) =>
        q.habit.schedule.kind === 'days' &&
        q.kept.scheduled >= 3 &&
        q.kept.kept / q.kept.scheduled < 0.5 &&
        (q.quota ?? 0) > 1,
    )
    .sort((a, b) => a.kept.kept / a.kept.scheduled - b.kept.kept / b.kept.scheduled)[0];
  if (struggling) {
    const { habit, kept } = struggling;
    const from = struggling.quota ?? 1;
    const to = lowerQuota(habit, from);
    if (to < from) {
      return {
        kind: 'quota',
        habitId: habit.id,
        from,
        to,
        why: `${habit.name} · kept ${kept.kept} of ${kept.scheduled} days`.toUpperCase(),
        text: `${habit.name} ${fmtQuota(habit, from)} → ${fmtQuota(habit, to)}`,
        rule: `${habit.name} · ${fmtQuota(habit, to)} a day from ${formatDayLabel(nextWeek).replace(',', '')}`,
      };
    }
  }
  if (tracking.slips >= 2) {
    const rule = topReason ? REASONS[topReason]?.rule : null;
    if (rule) {
      return {
        kind: 'rule',
        why: `${tracking.slips} Slips · top reason ${reasonLabel(topReason!)}`.toUpperCase(),
        text: rule,
        rule,
      };
    }
    if (tracking.topTrigger) {
      const app = appLabel(tracking.topTrigger);
      const ruleText = `No ${app} before the first focus block`;
      return {
        kind: 'rule',
        why: `${tracking.slips} Slips · top trigger ${app}`.toUpperCase(),
        text: ruleText,
        rule: ruleText,
      };
    }
  }
  return null;
}

/** Monday-start (or whatever weekStartsOn says) week of `day`, and the default week to review. */
export function reviewWeek(today: Day, weekStartsOn: WeekStartsOn): Day {
  const start = weekStart(today, weekStartsOn);
  // From the week's last day the review is of this week; before that, of last week.
  return addDays(start, 6) === today ? start : addDays(start, -7);
}
