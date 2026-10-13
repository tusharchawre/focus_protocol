// When a routine is "on" during the day, for grouping on Habits. Pure TS so `bun test` can run it.

import type { Settings } from '../settings/model';
import { minuteOfDay, parseTimeOfDay } from '../time';
import type { RoutineTrigger } from './model';

type WindowSettings = Pick<
  Settings,
  | 'dayBoundaryHour'
  | 'timeZone'
  | 'wakeTarget'
  | 'wakeRoutineOpenHours'
  | 'bedtimeProtocol'
  | 'nightRoutineLeadMinutes'
>;

/** [start, end) in minutes since midnight, or null for routines with no time of day. */
export function routineWindow(trigger: RoutineTrigger, settings: WindowSettings) {
  if (trigger === 'wake_up') {
    // From the start of the day until a few hours after the wake target.
    return {
      start: settings.dayBoundaryHour * 60,
      end: parseTimeOfDay(settings.wakeTarget) + settings.wakeRoutineOpenHours * 60,
    };
  }
  if (trigger === 'night') {
    const bedtime = parseTimeOfDay(settings.bedtimeProtocol);
    return { start: bedtime - settings.nightRoutineLeadMinutes, end: bedtime };
  }
  return null;
}

/** Minutes since the start of the logical day (the boundary hour), 0–1439. */
function sinceDayStart(minute: number, boundaryHour: number) {
  return (((minute - boundaryHour * 60) % 1440) + 1440) % 1440;
}

/**
 * True when the routine's window hasn't started yet today, e.g. the night routine at 3 PM.
 * Routines without a time of day are never "later".
 */
export function isRoutineLater(trigger: RoutineTrigger, now: number, settings: WindowSettings) {
  const window = routineWindow(trigger, settings);
  if (!window) return false;
  const nowRel = sinceDayStart(minuteOfDay(now, settings.timeZone), settings.dayBoundaryHour);
  return nowRel < sinceDayStart(window.start, settings.dayBoundaryHour);
}

/** 'HH:MM' when the routine's window opens, or null. */
export function routineStartTime(trigger: RoutineTrigger, settings: WindowSettings) {
  const window = routineWindow(trigger, settings);
  if (!window) return null;
  const m = ((window.start % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}
