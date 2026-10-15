// Taps show at once. A tap records the day total it is about to write (check 1, uncheck 0,
// +N, a set total, kept 1 / missed −1), every screen shows habits with that total applied, and
// the entry goes once the reload agrees (or after a few seconds, if the write failed). The
// write itself is unchanged and still decides against the database.

import { useEffect, useSyncExternalStore } from 'react';

import type { Day } from '@/time';

import type { HabitDayState } from './model';
import { isDone } from './progress';

/** An entry the reload hasn't confirmed by then is dropped (the write must have failed). */
const EXPIRE_MS = 3000;

type Pending = { value: number; at: number };

let pending: ReadonlyMap<string, Pending> = new Map();
const listeners = new Set<() => void>();
const keyOf = (habitId: number, day: Day) => `${habitId}|${day}`;

function publish(next: ReadonlyMap<string, Pending>) {
  pending = next;
  listeners.forEach((l) => l());
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Shows `value` as the habit's total for `day` until the database says so too. */
export function expectDayTotal(habitId: number, day: Day, value: number, now = Date.now()) {
  publish(new Map(pending).set(keyOf(habitId, day), { value, at: now }));
}

function drop(keys: string[]) {
  if (keys.length === 0) return;
  const next = new Map(pending);
  keys.forEach((k) => next.delete(k));
  publish(next);
}

/** One habit with an expected day total applied: value, done, missed, streak, week, recent. */
export function withTotal(habit: HabitDayState, value: number): HabitDayState {
  if (value === habit.value) return habit;
  const done = isDone(habit, value);
  const turned = Number(done) - Number(habit.done);
  return {
    ...habit,
    value,
    done,
    missed: habit.type === 'avoid' && value <= -1,
    // Today counts toward the streak once done; the rest of the streak is unchanged.
    streak: habit.streak === null ? null : Math.max(0, habit.streak + turned),
    week: habit.week ? { ...habit.week, done: Math.max(0, habit.week.done + turned) } : null,
    recent: habit.recent.map((r, i) => (i === habit.recent.length - 1 ? { ...r, value } : r)),
  };
}

/** Habits for `day` as they'll be once the taps in flight land. */
export function useOptimisticHabits<T extends HabitDayState[] | undefined>(habits: T, day: Day): T {
  const current = useSyncExternalStore(subscribe, () => pending);

  // Entries the loaded data already shows, or that are too old, are done with.
  useEffect(() => {
    if (!habits || current.size === 0) return;
    const now = Date.now();
    const settled = [...current].filter(([key, p]) => {
      if (now - p.at > EXPIRE_MS) return true;
      const habit = habits.find((h) => keyOf(h.id, day) === key);
      return habit !== undefined && habit.value === p.value;
    });
    drop(settled.map(([key]) => key));
  }, [habits, current, day]);

  // Old entries also go without a reload to trigger the effect above.
  useEffect(() => {
    if (current.size === 0) return;
    const timer = setTimeout(() => drop([...current.keys()]), EXPIRE_MS);
    return () => clearTimeout(timer);
  }, [current]);

  if (!habits || current.size === 0) return habits;
  return habits.map((h) => {
    const p = current.get(keyOf(h.id, day));
    return p ? withTotal(h, p.value) : h;
  }) as T;
}
