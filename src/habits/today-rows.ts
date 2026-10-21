// Today's habit rows on the home screen: NAME · done / target. Pure, so it can be tested.

import type { HabitDayState } from './model';

export type TodayRow = {
  id: number;
  name: string;
  /** "1 / 1", "20 / 60m", "30 / 50 pages". */
  amount: string;
  done: boolean;
  /** A sick day, or a day off for a work habit: not judged today. */
  paused: boolean;
};

/**
 * One row per habit the day asks for: the wake-up routine first (in its order), then the
 * growth quotas. Protocols aren't here: they're kept or missed, not counted up.
 */
export function todayRows(habits: HabitDayState[], wakeUpRoutineId: number | null): TodayRow[] {
  const wakeUp = habits.filter((h) => wakeUpRoutineId !== null && h.routineId === wakeUpRoutineId);
  const growth = habits.filter(
    (h) => h.category === 'growth' && h.type !== 'avoid' && !wakeUp.includes(h),
  );
  return [...wakeUp, ...growth]
    .filter((h) => h.type !== 'avoid')
    .map((h) => ({
      id: h.id,
      name: h.name,
      amount: amountOf(h),
      done: h.done,
      paused: h.paused,
    }));
}

function amountOf(h: HabitDayState) {
  const value = Math.max(0, h.value);
  if (h.type === 'timed') return `${value} / ${h.target}m`;
  if (h.type === 'count') return `${value} / ${h.target}${h.unit ? ` ${h.unit}` : ''}`;
  return `${h.done ? 1 : 0} / 1`;
}
