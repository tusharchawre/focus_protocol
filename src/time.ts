// Day math for Focus Protocol. Pure TS, no React Native or DB imports, so `bun test` can
// run it. The boundary hour and timezone are user settings, passed in by the caller.

/** A logical day as 'YYYY-MM-DD'. */
export type Day = string;

/** 0 = Sunday … 6 = Saturday (JS convention). */
export type WeekStartsOn = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export type DayConfig = {
  /** Local hour (0–23) when a new day starts. With 4, 01:30 on Tuesday still belongs to Monday. */
  boundaryHour: number;
  /** IANA timezone, e.g. 'Asia/Kolkata'. */
  timeZone: string;
};

const DAY_MS = 24 * 60 * 60 * 1000;

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string) {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

/** Wall-clock calendar date and hour of `ts` in `timeZone`. */
function localParts(ts: number, timeZone: string) {
  const parts: Record<string, string> = {};
  for (const { type, value } of formatterFor(timeZone).formatToParts(new Date(ts))) {
    parts[type] = value;
  }
  // Some engines ignore hourCycle and return a 12h hour plus a dayPeriod; normalise to 0–23.
  let hour = Number(parts.hour) % 24;
  if (parts.dayPeriod) hour = (hour % 12) + (/p/i.test(parts.dayPeriod) ? 12 : 0);
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    hour,
    minute: Number(parts.minute),
  };
}

/** Minutes since local midnight (0–1439) of `ts` in `timeZone`. */
export function minuteOfDay(ts: number, timeZone: string): number {
  const { hour, minute } = localParts(ts, timeZone);
  return hour * 60 + minute;
}

/** 'HH:MM' → minutes since midnight. */
export function parseTimeOfDay(time: string): number {
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m;
}

/** Whether `minute` falls in [start, end), wrapping past midnight when end < start. */
export function isWithinMinutes(minute: number, start: number, end: number): boolean {
  const norm = (n: number) => ((n % 1440) + 1440) % 1440;
  const [m, a, b] = [norm(minute), norm(start), norm(end)];
  return a <= b ? m >= a && m < b : m >= a || m < b;
}

/** The logical day a timestamp belongs to, using the local wall clock in `timeZone`. */
export function dayOf(ts: number, { boundaryHour, timeZone }: DayConfig): Day {
  const { date, hour } = localParts(ts, timeZone);
  return hour < boundaryHour ? addDays(date, -1) : date;
}

/** The device's IANA timezone. */
export function deviceTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

function dayToUtcMs(day: Day): number {
  return Date.parse(`${day}T00:00:00Z`);
}

/** `day` moved by `n` days (negative goes back). */
export function addDays(day: Day, n: number): Day {
  return new Date(dayToUtcMs(day) + n * DAY_MS).toISOString().slice(0, 10);
}

/** Whole days from `a` to `b` (positive when b is later). */
export function daysBetween(a: Day, b: Day): number {
  return Math.round((dayToUtcMs(b) - dayToUtcMs(a)) / DAY_MS);
}

/** 0 = Monday … 6 = Sunday. Used for the weekday bitmask in habit schedules. */
export function weekdayOf(day: Day): number {
  return (new Date(dayToUtcMs(day)).getUTCDay() + 6) % 7;
}

/** First day of `day`'s week. */
export function weekStart(day: Day, weekStartsOn: WeekStartsOn): Day {
  const jsWeekday = new Date(dayToUtcMs(day)).getUTCDay();
  return addDays(day, -((jsWeekday - weekStartsOn + 7) % 7));
}

/** 'HH:MM' or 'H:MM' → '04:00', '19:30': 24-hour, zero-padded. */
export function formatTimeOfDay(time: string): string {
  const [h, m] = time.split(':').map(Number);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** Offset of `timeZone` from UTC at instant `ts`, in minutes (IST = +330). */
function utcOffsetMinutes(ts: number, timeZone: string): number {
  const { date, hour, minute } = localParts(ts, timeZone);
  const asUtc = Date.parse(`${date}T00:00:00Z`) + (hour * 60 + minute) * 60_000;
  return Math.round((asUtc - Math.floor(ts / 60_000) * 60_000) / 60_000);
}

/**
 * Epoch ms for wall-clock `time` ('HH:MM') during logical `day`. Times before the boundary
 * hour fall on the next calendar date: with a 4 AM boundary, 1:00 on Monday's logical day is
 * Tuesday 1:00 AM. Across a DST change: a time that happens twice is its first one, a time the
 * clocks skip is the moment after the jump (02:30 on a spring-forward night is 03:30).
 */
export function timestampAt(day: Day, time: string, { boundaryHour, timeZone }: DayConfig): number {
  // Pure, and asked for the same few (day, time) pairs over and over (every day window).
  const key = `${day}|${time}|${boundaryHour}|${timeZone}`;
  const hit = timestampCache.get(key);
  if (hit !== undefined) return hit;
  const ts = computeTimestampAt(day, time, boundaryHour, timeZone);
  if (timestampCache.size >= TIMESTAMP_CACHE_MAX) timestampCache.clear();
  timestampCache.set(key, ts);
  return ts;
}

const timestampCache = new Map<string, number>();
const TIMESTAMP_CACHE_MAX = 4000;

function computeTimestampAt(day: Day, time: string, boundaryHour: number, timeZone: string) {
  const minutes = parseTimeOfDay(time);
  const date = minutes < boundaryHour * 60 ? addDays(day, 1) : day;
  const wallAsUtc = Date.parse(`${date}T00:00:00Z`) + minutes * 60_000;
  // The offsets a day either side: equal except around a DST change.
  const before = utcOffsetMinutes(wallAsUtc - 86_400_000, timeZone);
  const after = utcOffsetMinutes(wallAsUtc + 86_400_000, timeZone);
  const valid = [...new Set([before, after])]
    .map((offset) => wallAsUtc - offset * 60_000)
    .filter((ts) => utcOffsetMinutes(ts, timeZone) === (wallAsUtc - ts) / 60_000);
  // Twice (clocks went back): the earlier. Never (clocks went forward): the offset before the
  // jump, which lands just after it.
  return valid.length > 0 ? Math.min(...valid) : wallAsUtc - before * 60_000;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** 'Tue, 13 Oct' */
export function formatDayLabel(day: Day): string {
  const date = new Date(dayToUtcMs(day));
  return `${WEEKDAYS[date.getUTCDay()]}, ${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`;
}

/** A week from its first day: '12–18 Oct', '28 Sep – 4 Oct'. */
export function formatWeekRange(start: Day): string {
  const a = new Date(dayToUtcMs(start));
  const b = new Date(dayToUtcMs(addDays(start, 6)));
  return a.getUTCMonth() === b.getUTCMonth()
    ? `${a.getUTCDate()}–${b.getUTCDate()} ${MONTHS[b.getUTCMonth()]}`
    : `${a.getUTCDate()} ${MONTHS[a.getUTCMonth()]} – ${b.getUTCDate()} ${MONTHS[b.getUTCMonth()]}`;
}

/** Minutes since the start of the logical day (the boundary hour), 0–1439. */
export function minutesSinceDayStart(minute: number, boundaryHour: number): number {
  return (((minute - boundaryHour * 60) % 1440) + 1440) % 1440;
}

/**
 * Whether wall-clock `time` ('HH:MM') is still ahead of `now` within the current logical day.
 * A time exactly at the boundary (4 AM bedtime with a 4 AM boundary) is the day's last moment.
 */
export function isLaterToday(time: string, now: number, { boundaryHour, timeZone }: DayConfig) {
  const target = minutesSinceDayStart(parseTimeOfDay(time), boundaryHour) || 1440;
  return minutesSinceDayStart(minuteOfDay(now, timeZone), boundaryHour) < target;
}

/** '13:40' for `ts` in `timeZone` (24-hour). */
export function formatClock(ts: number, timeZone: string) {
  const minute = minuteOfDay(ts, timeZone);
  return `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
}

/** Minutes as '45m', '1h 05m', '2h'; whole and half hours from an hour up as '1.5h'. */
export function formatMinutes(minutes: number, { halfHours = false } = {}) {
  const m = Math.round(Math.abs(minutes));
  if (halfHours && m >= 60 && m % 30 === 0) return `${m / 60}h`;
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return m % 60 === 0 ? `${h}h` : `${h}h ${String(m % 60).padStart(2, '0')}m`;
}
