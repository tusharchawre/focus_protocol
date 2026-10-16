import { dayWindow } from '@/tracking/derive';
import { type DayConfig, formatMinutes } from '@/time';

/** '4h 15m', '2h', '45m'. */
export const duration = (minutes: number) => formatMinutes(minutes);

/** Focus amounts read best in minutes up to 3 hours: '75m', then '3h 10m'. */
export const focusAmount = (minutes: number) =>
  Math.abs(minutes) < 180 ? `${Math.round(minutes)}m` : formatMinutes(minutes);

const pad = (n: number) => String(n).padStart(2, '0');

/** Minutes after the day's start (04:00 = 0) as a 24-hour clock time: '12:22'. */
export function dayMinuteClock(minute: number, boundaryHour: number) {
  const m = (Math.round(minute) + boundaryHour * 60) % 1440;
  return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
}

/** Hour axis label for the nth hour after the day's start: '04', '10', '16', '22'. */
export function hourLabel(hourIndex: number, boundaryHour: number) {
  return pad((boundaryHour + hourIndex) % 24);
}

/** The nth hour after the day's start as a clock time: '22:00'. */
export function hourClock(hourIndex: number, boundaryHour: number) {
  return `${hourLabel(hourIndex, boundaryHour)}:00`;
}

/** 'Mon 12' for a day. */
export function shortDay(day: string) {
  const date = new Date(`${day}T00:00:00Z`);
  return `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][date.getUTCDay()]} ${date.getUTCDate()}`;
}

/** Package name → app label, falling back to the last part of the package. */
export const appName = (names: Map<string, string>, app: string) =>
  names.get(app) ?? app.split('.').at(-1) ?? app;

/** Minutes after waking: '+2h', '+1h 30m', '+45m'. */
export const afterWake = (minutes: number) => `+${formatMinutes(minutes)}`;

/** Last night's idle stretch inside the day, in minutes after the day's start, for the Timeline. */
export function downtimeMinutes(
  night: { start: number; end: number } | null,
  day: { day: string; config: DayConfig },
) {
  if (!night) return null;
  const { start } = dayWindow(day.day, day.config);
  if (night.end <= start) return null;
  return { from: Math.max(night.start - start, 0) / 60_000, to: (night.end - start) / 60_000 };
}

/** Where the day is now, in minutes after its start (for the Timeline's now line). */
export function nowMinute(day: { day: string; config: DayConfig; now: number }) {
  const { start, end } = dayWindow(day.day, day.config);
  if (day.now >= end) return null;
  return Math.max(day.now - start, 0) / 60_000;
}
