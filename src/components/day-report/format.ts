import { formatMinutes, minuteOfDay } from '@/time';

/** '4h 15m', '2h', '45m'. */
export const duration = (minutes: number) => formatMinutes(minutes);

/** Focus amounts read best in minutes up to 3 hours: '75m', then '3h 10m'. */
export const focusAmount = (minutes: number) =>
  Math.abs(minutes) < 180 ? `${Math.round(minutes)}m` : formatMinutes(minutes);

/** Minutes after the day's start (4 AM = 0) as a clock time: '12:22 PM'. */
export function dayMinuteClock(minute: number, boundaryHour: number) {
  const m = (Math.round(minute) + boundaryHour * 60) % 1440;
  const h = Math.floor(m / 60);
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m % 60).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

/** Compact table time: '2:19 P'. */
export function shortClock(ts: number, timeZone: string) {
  const m = minuteOfDay(ts, timeZone);
  const h = Math.floor(m / 60);
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m % 60).padStart(2, '0')} ${h < 12 ? 'A' : 'P'}`;
}

/** Hour axis label for the nth hour after the day's start: '4A', '10A', '4P', '10P'. */
export function hourLabel(hourIndex: number, boundaryHour: number) {
  const h = (boundaryHour + hourIndex) % 24;
  return `${h % 12 === 0 ? 12 : h % 12}${h < 12 ? 'A' : 'P'}`;
}

/** 'Mon 12' for a day. */
export function shortDay(day: string) {
  const date = new Date(`${day}T00:00:00Z`);
  return `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][date.getUTCDay()]} ${date.getUTCDate()}`;
}

/** Package name → app label, falling back to the last part of the package. */
export const appName = (names: Map<string, string>, app: string) =>
  names.get(app) ?? app.split('.').at(-1) ?? app;
