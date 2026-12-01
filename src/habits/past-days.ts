// Past days a habit can still be fixed on (a tick or a count forgotten at the time). Pure.

import { addDays, type Day, formatDayLabel } from '../time';
import type { Habit } from './model';
import { isScheduledOn } from './progress';

/** How far back a missed day can be fixed: the last week. */
export const PAST_DAYS = 7;

/** Days before `today` the habit existed and was scheduled on, newest first. */
export function pastDays(
  habit: Pick<Habit, 'schedule' | 'createdDay'>,
  today: Day,
  n = PAST_DAYS,
): Day[] {
  const days: Day[] = [];
  for (let i = 1; i <= n; i++) {
    const day = addDays(today, -i);
    if (day < habit.createdDay) break;
    if (isScheduledOn(habit, day)) days.push(day);
  }
  return days;
}

/** 'Today', 'Yesterday', else 'Tue, 28 Oct'. */
export function dayName(day: Day, today: Day) {
  if (day === today) return 'Today';
  if (day === addDays(today, -1)) return 'Yesterday';
  return formatDayLabel(day);
}
