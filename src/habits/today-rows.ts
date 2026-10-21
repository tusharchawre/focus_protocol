// Today's habit rows on the home screen: NAME · done / target. Pure, so it can be tested.

import type { HabitDayState, Routine } from './model';

export type TodayRow = {
  /** 'habit:12' or 'routine:3'. */
  key: string;
  name: string;
  /** "1 / 1", "20 / 60m", "30 / 50 pages"; a routine: its habits done of its habits. */
  amount: string;
  done: boolean;
  /** A sick day, or a day off for a work habit: not judged today. */
  paused: boolean;
};

/** Built-in routines read as one word: WAKE-UP 2/4, NIGHT 0/3. */
const routineName = (r: Routine) =>
  r.trigger === 'wake_up' ? 'Wake-up' : r.trigger === 'night' ? 'Night' : r.name;

/**
 * One row per habit scheduled today, each routine collapsed to one row: the wake-up routine
 * first, then habits on their own (in their order), then custom routines, the night routine last.
 * Protocols aren't here: they're kept or missed, not counted up.
 */
export function todayRows(habits: HabitDayState[], routines: Routine[]): TodayRow[] {
  const counted = habits.filter((h) => h.type !== 'avoid');
  const routineRow = (r: Routine): TodayRow | null => {
    const items = counted.filter((h) => h.routineId === r.id);
    if (items.length === 0) return null;
    const live = items.filter((h) => !h.paused);
    const done = live.filter((h) => h.done).length;
    return {
      key: `routine:${r.id}`,
      name: routineName(r),
      amount: `${done} / ${live.length}`,
      done: live.length > 0 && done === live.length,
      paused: live.length === 0,
    };
  };
  const byTrigger = (t: Routine['trigger']) => routines.filter((r) => r.trigger === t);
  const routineIds = new Set(routines.map((r) => r.id));
  const single = counted
    .filter((h) => h.routineId === null || !routineIds.has(h.routineId))
    .map((h): TodayRow => ({
      key: `habit:${h.id}`,
      name: h.name,
      amount: amountOf(h),
      done: h.done,
      paused: h.paused,
    }));
  return [
    ...byTrigger('wake_up').map(routineRow),
    ...single,
    ...byTrigger('custom').map(routineRow),
    ...byTrigger('night').map(routineRow),
  ].filter((r): r is TodayRow => r !== null);
}

function amountOf(h: HabitDayState) {
  const value = Math.max(0, h.value);
  if (h.type === 'timed') return `${value} / ${h.target}m`;
  if (h.type === 'count') return `${value} / ${h.target}${h.unit ? ` ${h.unit}` : ''}`;
  return `${h.done ? 1 : 0} / 1`;
}
