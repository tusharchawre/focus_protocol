// The numbers behind the Today card and the "Where today went" report. Pure functions over
// derived day inputs: nothing here is stored, and every sentence the UI shows is built from
// these results, never hardcoded.

import type { FocusSession } from '@/db/repos/sessions';
import { minuteOfDay, minutesSinceDayStart } from '@/time';

import { classOf } from './apps';
import {
  type AppUse,
  type ChillSettings,
  type DayInput,
  dayWindow,
  firstChill,
  type FirstChill,
  type Interval,
  appUses,
  junkTest,
  mergeSessions,
  normalizeEvents,
  tailUses,
  utilityWindows,
  type Wake,
  wakeFor,
} from './derive';
import type { DayType } from './focus';
import type { AppClass } from './types';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** Days needed on each side of the cutoff before comparing them. */
export const MIN_DAYS_PER_SIDE = 5;

const ms = (i: Interval) => i.end - i.start;
const toMinutes = (msValue: number) => Math.round(msValue / MINUTE);

function clip(i: Interval, to: Interval): Interval | null {
  const start = Math.max(i.start, to.start);
  const end = Math.min(i.end, to.end);
  return end > start ? { start, end } : null;
}

/** The part of the day that has happened: [day start, now) clipped to the day. */
export function elapsed(input: DayInput): Interval {
  const window = dayWindow(input.day, input.config);
  return { start: window.start, end: Math.min(Math.max(input.now, window.start), window.end) };
}

/** App uses inside the elapsed day, clipped to it. */
function dayUses(input: DayInput): AppUse[] {
  const span = elapsed(input);
  return appUses(input.events, input.now)
    .map((u) => {
      const c = clip(u, span);
      return c ? { app: u.app, ...c } : null;
    })
    .filter((u): u is AppUse => u !== null);
}

/** Focus within the elapsed day; a session cut by `now` counts its share of minutes. */
function dayFocus(input: DayInput): FocusSession[] {
  const span = elapsed(input);
  return input.focus
    .filter((f) => f.end > span.start && f.start < span.end)
    .map((f) => {
      const c = clip(f, span)!;
      const share = f.end > f.start ? (c.end - c.start) / (f.end - f.start) : 1;
      return share >= 1 ? f : { ...f, ...c, minutes: Math.round(f.minutes * share) };
    });
}

/** The same day seen at the time of day `reference` has reached today (for fair comparisons). */
export function asOfSameTime(input: DayInput, reference: DayInput): DayInput {
  const ref = elapsed(reference);
  const window = dayWindow(input.day, input.config);
  return { ...input, now: Math.min(window.start + (ref.end - ref.start), input.now) };
}

/** Same-app uses under a minute apart, merged: what a person would call one session. */
export const appSessions = mergeSessions;

// ─── Minutes per hour ────────────────────────────────────────────────────────

/**
 * Minutes per category; `tail` is the part of `junk` that came before waking. `unconfirmed`:
 * idle work-block time with no answer yet; `off`: answered "not focus" (or the rest of a
 * partial). Neither counts as anything.
 */
export type HourBar = {
  utility: number;
  focus: number;
  other: number;
  junk: number;
  tail: number;
  unconfirmed: number;
  off: number;
};
const BAR_PRIORITY = ['junk', 'focus', 'utility', 'other', 'unconfirmed', 'off'] as const;

/**
 * 24 hours from the day's start, each with minutes of Junk, focus, calls/hotspot and other
 * apps, then Unconfirmed and Off windows. Every moment counts once, in that order of priority,
 * so a bar never passes 60. Junk before `wakeAt` is also counted as `tail`.
 */
export function hourBars(
  input: DayInput,
  wakeAt: number | null = null,
  windows: { unconfirmed: Interval[]; off: Interval[] } = { unconfirmed: [], off: [] },
): HourBar[] {
  const span = elapsed(input);
  const uses = dayUses(input);
  const isJunk = junkTest(input);
  const layers: Record<(typeof BAR_PRIORITY)[number], Interval[]> = {
    junk: uses.filter(isJunk),
    focus: dayFocus(input),
    utility: utilityWindows(input.events, input.now),
    other: uses.filter((u) => !isJunk(u)),
    unconfirmed: windows.unconfirmed,
    off: windows.off,
  };
  const bars: HourBar[] = Array.from({ length: 24 }, () => ({
    utility: 0,
    focus: 0,
    other: 0,
    junk: 0,
    tail: 0,
    unconfirmed: 0,
    off: 0,
  }));

  // One sweep over every interval's edges (plus the hour marks), keeping a count of open
  // intervals per layer: each stretch between two edges goes to the highest-priority open layer.
  // Linear in the number of intervals, where checking every layer at every edge was quadratic.
  const edges: { t: number; layer: number; delta: number }[] = [];
  BAR_PRIORITY.forEach((kind, layer) => {
    for (const i of layers[kind]) {
      const c = clip(i, span);
      if (c && c.end > c.start) {
        edges.push({ t: c.start, layer, delta: 1 });
        edges.push({ t: c.end, layer, delta: -1 });
      }
    }
  });
  for (let h = 1; h < 24; h++) {
    const t = span.start + h * HOUR;
    if (t < span.end) edges.push({ t, layer: -1, delta: 0 });
  }
  edges.sort((x, y) => x.t - y.t);
  const open = BAR_PRIORITY.map(() => 0);
  let from = span.start;
  for (let k = 0; k <= edges.length; k++) {
    const t = k < edges.length ? edges[k].t : span.end;
    if (t > from) {
      const layer = open.findIndex((n) => n > 0);
      if (layer >= 0) {
        const kind = BAR_PRIORITY[layer];
        const hour = Math.min(23, Math.floor((from - span.start) / HOUR));
        bars[hour][kind] += (t - from) / MINUTE;
        if (kind === 'junk' && wakeAt !== null && (from + t) / 2 < wakeAt)
          bars[hour].tail += (t - from) / MINUTE;
      }
      from = t;
    }
    if (k < edges.length && edges[k].layer >= 0) open[edges[k].layer] += edges[k].delta;
  }
  for (const bar of bars) {
    for (const key of [...BAR_PRIORITY, 'tail'] as const) bar[key] = Math.round(bar[key] * 10) / 10;
  }
  return bars;
}

// ─── One day's numbers ───────────────────────────────────────────────────────

export type DayStats = {
  day: string;
  hasData: boolean;
  chill: FirstChill;
  firstJunk: { at: number; app: string } | null;
  /** Minutes after the day's start (4 AM = 0), for averaging times of day. */
  firstJunkMinute: number | null;
  /** Minutes from waking to the first Junk (from the wake target on a sleepless day). */
  firstJunkAfterWake: number | null;
  wake: Wake;
  /** Junk minutes between the day's start and waking: last night's tail, inside `junk`. */
  tail: number;
  /** Focus that ended before the first Junk; with no Junk yet, all focus so far. */
  focusBefore: number;
  focus: number;
  junk: number;
  other: number;
  /** Junk + other apps. */
  screen: number;
  pickups: number;
  /** Sick days and days off are left out of averages and comparisons. */
  dayType: DayType;
};

export function dayStats(input: DayInput, settings: ChillSettings): DayStats {
  const uses = dayUses(input);
  const isJunk = junkTest(input);
  const junk = uses.filter(isJunk);
  const other = uses.filter((u) => !isJunk(u));
  const focusList = dayFocus(input);
  const focus = focusList.reduce((sum, f) => sum + f.minutes, 0);
  const chill = firstChill(input, settings);
  const wake = wakeFor(input, settings);
  const firstJunk =
    chill.status === 'earned' || chill.status === 'slip' || chill.status === 'unknown'
      ? { at: chill.at, app: chill.app }
      : chill.status === 'excused' && chill.at !== null && chill.app !== null
        ? { at: chill.at, app: chill.app }
        : null;
  const focusBefore = firstJunk
    ? focusList.filter((f) => f.end <= firstJunk.at).reduce((sum, f) => sum + f.minutes, 0)
    : focus;
  const junkMinutes = toMinutes(junk.reduce((sum, u) => sum + ms(u), 0));
  const otherMinutes = toMinutes(other.reduce((sum, u) => sum + ms(u), 0));
  return {
    day: input.day,
    hasData: chill.status !== 'noData',
    chill,
    firstJunk,
    firstJunkMinute: firstJunk
      ? minutesSinceDayStart(
          minuteOfDay(firstJunk.at, input.config.timeZone),
          input.config.boundaryHour,
        )
      : null,
    firstJunkAfterWake:
      firstJunk && wake.status !== 'pending'
        ? Math.max(0, toMinutes(firstJunk.at - wake.at))
        : null,
    wake,
    tail: toMinutes(tailUses(input, settings).reduce((sum, u) => sum + ms(u), 0)),
    focusBefore,
    focus,
    junk: junkMinutes,
    other: otherMinutes,
    screen: junkMinutes + otherMinutes,
    pickups: pickups(input),
    dayType: input.dayType ?? 'normal',
  };
}

/** Times the phone was unlocked (screen-ons where the phone reports no unlocks). */
export function pickups(input: DayInput): number {
  const span = elapsed(input);
  const events = normalizeEvents(input.events).filter((e) => e.ts >= span.start && e.ts < span.end);
  const unlocks = events.filter((e) => e.kind === 'unlock').length;
  return unlocks > 0 ? unlocks : events.filter((e) => e.kind === 'screen_on').length;
}

/** Median length of a screen-on stretch, in ms, or null with none. */
export function medianScreenSession(input: DayInput): number | null {
  const span = elapsed(input);
  const lengths: number[] = [];
  let on: number | null = null;
  for (const e of normalizeEvents(input.events)) {
    if (e.ts < span.start || e.ts >= span.end) continue;
    if ((e.kind === 'screen_on' || e.kind === 'unlock' || e.kind === 'startup') && on === null)
      on = e.ts;
    if ((e.kind === 'screen_off' || e.kind === 'shutdown') && on !== null) {
      lengths.push(e.ts - on);
      on = null;
    }
  }
  if (lengths.length === 0) return null;
  lengths.sort((a, b) => a - b);
  const mid = Math.floor(lengths.length / 2);
  return lengths.length % 2 ? lengths[mid] : (lengths[mid - 1] + lengths[mid]) / 2;
}

export function longestFocus(input: DayInput): FocusSession | null {
  return dayFocus(input).reduce<FocusSession | null>(
    (best, f) => (!best || f.minutes > best.minutes ? f : best),
    null,
  );
}

export type Averages = {
  /** Days that had any data. */
  days: number;
  firstJunkMinute: number | null;
  focus: number;
  focusBefore: number;
  junk: number;
  screen: number;
  pickups: number;
};

/**
 * Means over normal days with data; the first-junk time over days that had one. Sick days
 * and days off are left out.
 */
export function averages(stats: DayStats[]): Averages {
  const withData = stats.filter((s) => s.hasData && s.dayType === 'normal');
  const mean = (values: number[]) =>
    values.length ? Math.round(values.reduce((a, b) => a + b, 0) / values.length) : 0;
  const firsts = withData.map((s) => s.firstJunkMinute).filter((m): m is number => m !== null);
  return {
    days: withData.length,
    firstJunkMinute: firsts.length ? mean(firsts) : null,
    focus: mean(withData.map((s) => s.focus)),
    focusBefore: mean(withData.map((s) => s.focusBefore)),
    junk: mean(withData.map((s) => s.junk)),
    screen: mean(withData.map((s) => s.screen)),
    pickups: mean(withData.map((s) => s.pickups)),
  };
}

// ─── How Junk happens ────────────────────────────────────────────────────────

export const JUNK_BUCKETS = [
  { label: '< 1m', upTo: 1 },
  { label: '1–5m', upTo: 5 },
  { label: '5–15m', upTo: 15 },
  { label: '15m +', upTo: Infinity },
] as const;

export type JunkBucket = { label: string; count: number; minutes: number };

/**
 * Junk sessions grouped by length. A session (same-app uses under a minute apart) is as long as
 * the time spent in the app, not its span: the gaps a session bridges aren't Junk, so the
 * buckets add up to the day's Junk total.
 */
export function junkBuckets(input: DayInput): JunkBucket[] {
  // One pass, grouped as appSessions does (same app, under a minute apart), adding up the
  // time in the app rather than the span.
  const uses = dayUses(input)
    .filter(junkTest(input))
    .sort((a, b) => a.start - b.start);
  const used: number[] = [];
  let last: { app: string; end: number } | null = null;
  for (const u of uses) {
    if (last && last.app === u.app && u.start - last.end < MINUTE) {
      used[used.length - 1] += ms(u);
      last.end = Math.max(last.end, u.end);
    } else {
      used.push(ms(u));
      last = { app: u.app, end: u.end };
    }
  }
  return JUNK_BUCKETS.map((bucket, i) => {
    const from = i === 0 ? 0 : JUNK_BUCKETS[i - 1].upTo;
    const inBucket = used.filter((m) => m / MINUTE >= from && m / MINUTE < bucket.upTo);
    return {
      label: bucket.label,
      count: inBucket.length,
      minutes: toMinutes(inBucket.reduce((sum, m) => sum + m, 0)),
    };
  });
}

/**
 * Junk in [from, to] (a live session so far): minutes in Junk apps, clipped to the span, and the
 * app with the most. Judged like every other number (junkTest: browser grace, Not Junk).
 */
export function junkDuring(
  input: DayInput,
  from: number,
  to: number,
): { minutes: number; top: { app: string; minutes: number } | null } {
  const isJunk = junkTest(input);
  const byApp = new Map<string, number>();
  for (const u of appUses(input.events, input.now)) {
    const overlap = Math.min(u.end, to) - Math.max(u.start, from);
    if (overlap <= 0 || !isJunk(u)) continue;
    byApp.set(u.app, (byApp.get(u.app) ?? 0) + overlap);
  }
  const total = [...byApp.values()].reduce((sum, v) => sum + v, 0);
  const best = [...byApp].sort((a, b) => b[1] - a[1])[0];
  return {
    minutes: toMinutes(total),
    top: best ? { app: best[0], minutes: toMinutes(best[1]) } : null,
  };
}

/** Home screens are passed through, not used: left out of App Usage. */
const isLauncher = (app: string) => /launcher|\.home$|homescreen|systemui/i.test(app);

// ─── Apps ────────────────────────────────────────────────────────────────────

export type AppRow = { app: string; cls: AppClass; minutes: number; opens: number; vsAvg: number };

/** Today's most used apps with opens and the change against their average on earlier days. */
export function appRows(today: DayInput, earlier: DayInput[], limit = 6): AppRow[] {
  const minutesByApp = (input: DayInput) => {
    const totals = new Map<string, { ms: number; opens: number }>();
    for (const s of appSessions(dayUses(input))) {
      const t = totals.get(s.app) ?? { ms: 0, opens: 0 };
      t.ms += ms(s);
      t.opens += 1;
      totals.set(s.app, t);
    }
    return totals;
  };
  const todayTotals = minutesByApp(today);
  const history = earlier.map(minutesByApp).filter((m) => m.size > 0);
  return [...todayTotals]
    .filter(([app]) => !isLauncher(app))
    .map(([app, t]) => {
      const avgMs = history.length
        ? history.reduce((sum, m) => sum + (m.get(app)?.ms ?? 0), 0) / history.length
        : t.ms;
      return {
        app,
        cls: classOf(app, today.rules),
        minutes: toMinutes(t.ms),
        opens: t.opens,
        vsAvg: toMinutes(t.ms - avgMs),
      };
    })
    .filter((r) => r.minutes > 0)
    .sort((a, b) => b.minutes - a.minutes)
    .slice(0, limit);
}

// ─── Week patterns ───────────────────────────────────────────────────────────

/** The heaviest run of `hours` consecutive hours (wrapping) across days of junk-per-hour rows. */
export function junkCluster(rows: number[][], hours = 4) {
  const totals = Array.from({ length: 24 }, (_, h) =>
    rows.reduce((sum, r) => sum + (r[h] ?? 0), 0),
  );
  const all = totals.reduce((a, b) => a + b, 0);
  if (all < 30) return null;
  let best = { start: 0, minutes: -1 };
  for (let start = 0; start < 24; start++) {
    let minutes = 0;
    for (let k = 0; k < hours; k++) minutes += totals[(start + k) % 24];
    if (minutes > best.minutes) best = { start, minutes };
  }
  return { startHour: best.start, endHour: (best.start + hours) % 24, share: best.minutes / all };
}

/**
 * Junk totals on days whose first Junk came sooner than `afterWakeMin` after waking vs later.
 * Sleepless days are left out (their wake is a guess), and so are Unknown days (a would-be Slip
 * never answered), sick days and days off.
 * Null until there are MIN_DAYS_PER_SIDE
 * days on each side.
 */
export function earlyJunkCost(stats: DayStats[], afterWakeMin: number) {
  const days = stats.filter(
    (s) =>
      s.firstJunkAfterWake !== null &&
      s.wake.status === 'awake' &&
      s.dayType === 'normal' &&
      s.chill.status !== 'unknown',
  );
  const before = days.filter((s) => s.firstJunkAfterWake! < afterWakeMin);
  const after = days.filter((s) => s.firstJunkAfterWake! >= afterWakeMin);
  if (before.length < MIN_DAYS_PER_SIDE || after.length < MIN_DAYS_PER_SIDE) return null;
  const mean = (list: DayStats[]) =>
    Math.round(list.reduce((sum, s) => sum + s.junk, 0) / list.length);
  return {
    before: mean(before),
    after: mean(after),
    beforeDays: before.length,
    afterDays: after.length,
  };
}
