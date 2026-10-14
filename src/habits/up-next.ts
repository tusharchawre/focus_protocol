import type { HabitDayState } from './model';

/** Done today, or a weekly habit that already hit its target this week. */
const finished = (h: HabitDayState) => h.done || (h.week !== null && h.week.done >= h.week.target);

/**
 * The most useful unfinished quota right now: timed habits before counts, ones already started
 * before untouched ones, then the user's own order. Null when every quota is finished.
 */
export function pickUpNext(habits: HabitDayState[]): HabitDayState | null {
  const open = habits.filter(
    (h) => h.category === 'growth' && (h.type === 'timed' || h.type === 'count') && !finished(h),
  );
  const rank = (h: HabitDayState) => (h.type === 'timed' ? 0 : 2) + (h.value > 0 ? 0 : 1);
  return [...open].sort((a, b) => rank(a) - rank(b) || a.sortOrder - b.sortOrder)[0] ?? null;
}

/** Growth quotas that exist today (timed or count). */
export const hasQuotas = (habits: HabitDayState[]) =>
  habits.some((h) => h.category === 'growth' && (h.type === 'timed' || h.type === 'count'));
