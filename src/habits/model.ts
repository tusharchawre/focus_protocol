import type { Day } from '../time';

export type HabitType = 'check' | 'timed' | 'count' | 'avoid';
export type HabitCategory = 'growth' | 'maintenance';
export type RoutineTrigger = 'wake_up' | 'night' | 'custom';

/** Specific weekdays (bitmask, Monday = bit 0) or a weekly count. */
export type Schedule = { kind: 'days'; days: number } | { kind: 'weekly'; timesPerWeek: number };

export const EVERY_DAY = 0b1111111;

/** Protocols the app can judge from phone tracking. */
export type AutoCheck = 'bedtime_off' | 'no_junk_until_work';

export type Habit = {
  id: number;
  name: string;
  type: HabitType;
  category: HabitCategory;
  pillar: string | null;
  routineId: number | null;
  sortOrder: number;
  schedule: Schedule;
  /** Minutes for timed habits, target count for count habits. */
  quota: number | null;
  whenThen: string | null;
  /** Count habits: what is counted, e.g. "pages". */
  unit: string | null;
  /** Avoid habits: when it's checked, 'HH:MM', e.g. "22:00" for "tonight". */
  checkAt: string | null;
  /** Avoid habits: checked automatically from tracking. A manual mark always wins. */
  autoCheck: AutoCheck | null;
  /** Timed habits: this is work. Its minutes decide whether First chill was earned. */
  isFocus: boolean;
  archived: boolean;
  createdDay: Day;
};

export type Routine = {
  id: number;
  name: string;
  sortOrder: number;
  trigger: RoutineTrigger;
};

/** Everything the screens need about one habit on one day. Derived, never stored. */
export type HabitDayState = Habit & {
  /**
   * Sum of today's log values: 1 for a check, minutes for timed, the count for count habits,
   * and +1 kept / −1 missed for avoid habits.
   */
  value: number;
  target: number;
  done: boolean;
  /** Avoid habits only: marked missed today (total −1). Unmarked days are neither. */
  missed: boolean;
  /** Today is a sick day, or a day off and this is work: not judged today (see pausedOn). */
  paused: boolean;
  /** When the latest (not undone) log today was written. */
  lastLogTs: number | null;
  /** Totals for the last 7 days, oldest first, ending today. */
  recent: { day: Day; value: number }[];
  /** Daily habits only. */
  streak: number | null;
  /** Weekly habits only. */
  week: { done: number; target: number } | null;
};
