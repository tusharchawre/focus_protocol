// Everything Today shows about the phone, derived from raw events. Pure functions: nothing
// here is stored, and every function takes `now` so tests can pin time.

import type { FocusSession } from '@/db/repos/sessions';
import {
  addDays,
  type Day,
  type DayConfig,
  minuteOfDay,
  minutesSinceDayStart,
  parseTimeOfDay,
  timestampAt,
} from '@/time';

import { classOf } from './apps';
import type { AppClass, TrackingEvent } from './types';

export type Interval = { start: number; end: number };

const HOUR = 60 * 60_000;
const MINUTE = 60_000;

// ─── Day window ──────────────────────────────────────────────────────────────

const pad = (n: number) => String(n).padStart(2, '0');

/** The logical day as [boundary, next boundary), e.g. 4 AM → 4 AM. */
export function dayWindow(day: Day, config: DayConfig): Interval {
  const boundary = `${pad(config.boundaryHour)}:00`;
  return {
    start: timestampAt(day, boundary, config),
    end: timestampAt(addDays(day, 1), boundary, config),
  };
}

/** Wall-clock `time` during `day`; a time on the boundary is the day's end, not its start. */
export function endOfDayTime(day: Day, time: string, config: DayConfig): number {
  return minutesSinceDayStart(parseTimeOfDay(time), config.boundaryHour) === 0
    ? dayWindow(day, config).end
    : timestampAt(day, time, config);
}

/**
 * A daily range ('00:00'–'02:00') as intervals inside `day`. A range that crosses the
 * boundary (03:00–05:00 with a 4 AM boundary) becomes two pieces: the tail of last night's
 * block at the start of the day and the head of tonight's at the end.
 */
export function rangeInDay(
  day: Day,
  range: { start: string; end: string },
  config: DayConfig,
): Interval[] {
  const window = dayWindow(day, config);
  const start = timestampAt(day, range.start, config);
  const end = endOfDayTime(day, range.end, config);
  if (start < end) return [{ start, end }];
  return [
    { start: window.start, end },
    { start, end: window.end },
  ].filter((i) => i.end > i.start);
}

// ─── Events ──────────────────────────────────────────────────────────────────

const KIND_ORDER: Record<TrackingEvent['kind'], number> = {
  // At the same instant: things ending sort before things starting.
  app_bg: 0,
  utility_end: 1,
  screen_off: 2,
  shutdown: 3,
  startup: 4,
  screen_on: 5,
  unlock: 6,
  utility_start: 7,
  app_fg: 8,
  window: 9,
};

/** Sorted by time and deduplicated: sources may deliver events late, twice or out of order. */
export function normalizeEvents(events: TrackingEvent[]): TrackingEvent[] {
  const seen = new Set<string>();
  const unique = events.filter((e) => {
    const key = `${e.kind}|${e.ts}|${e.app ?? ''}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return unique.sort((a, b) => a.ts - b.ts || KIND_ORDER[a.kind] - KIND_ORDER[b.kind]);
}

export type AppUse = { app: string; start: number; end: number };

/**
 * Foreground stretches per app. One app is in front at a time: a new app_fg, screen off or
 * shutdown ends the current one; an app still open is in use until `now`.
 */
export function appUses(events: TrackingEvent[], now: number): AppUse[] {
  const uses: AppUse[] = [];
  let open: { app: string; start: number } | null = null;
  const close = (end: number) => {
    if (open && end > open.start) uses.push({ app: open.app, start: open.start, end });
    open = null;
  };
  for (const e of normalizeEvents(events)) {
    if (e.ts > now) break;
    if (e.kind === 'app_fg' && e.app) {
      close(e.ts);
      open = { app: e.app, start: e.ts };
    } else if (e.kind === 'app_bg') {
      if (open?.app === e.app) close(e.ts);
    } else if (e.kind === 'screen_off' || e.kind === 'shutdown') {
      close(e.ts);
    }
  }
  close(now);
  return uses;
}

/** Calls and hotspot as intervals ('call' / 'hotspot'); one still running lasts until `now`. */
export function utilityWindows(
  events: TrackingEvent[],
  now: number,
): (Interval & { app: string })[] {
  const open = new Map<string, number>();
  const windows: (Interval & { app: string })[] = [];
  for (const e of normalizeEvents(events)) {
    if (e.ts > now) break;
    const key = e.app ?? 'utility';
    if (e.kind === 'utility_start' && !open.has(key)) open.set(key, e.ts);
    if (e.kind === 'utility_end' && open.has(key)) {
      windows.push({ app: key, start: open.get(key)!, end: e.ts });
      open.delete(key);
    }
  }
  for (const [app, start] of open) windows.push({ app, start, end: now });
  return windows.sort((a, b) => a.start - b.start);
}

export type OffWindow = Interval & { source: 'shutdown' | 'screen' };

/** Shutdown → startup pairs, and screen off → on pairs, in time order. */
function offWindows(events: TrackingEvent[]) {
  const shutdowns: OffWindow[] = [];
  const screens: OffWindow[] = [];
  let shutdownAt: number | null = null;
  let screenOffAt: number | null = null;
  for (const e of normalizeEvents(events)) {
    if (e.kind === 'shutdown') shutdownAt ??= e.ts;
    if (e.kind === 'startup' && shutdownAt !== null) {
      shutdowns.push({ start: shutdownAt, end: e.ts, source: 'shutdown' });
      shutdownAt = null;
    }
    if (e.kind === 'screen_off') screenOffAt ??= e.ts;
    if ((e.kind === 'screen_on' || e.kind === 'unlock' || e.kind === 'startup') && screenOffAt) {
      screens.push({ start: screenOffAt, end: e.ts, source: 'screen' });
      screenOffAt = null;
    }
    // A shutdown also turns the screen off; the startup ends both.
    if (e.kind === 'shutdown') screenOffAt ??= e.ts;
  }
  return { shutdowns, screens };
}

/**
 * Last night's phone-off window for `day`: the longest shutdown → startup that began between
 * 10 PM before the day and 2 PM into it. With no shutdowns, the longest screen-off gap of at
 * least `minMinutes`. Null when the phone was never off.
 */
export function overnightOff(
  events: TrackingEvent[],
  day: Day,
  config: DayConfig,
  minMinutes: number,
): OffWindow | null {
  const { start: dayStart } = dayWindow(day, config);
  const from = dayStart - 6 * HOUR;
  const to = dayStart + 10 * HOUR;
  const { shutdowns, screens } = offWindows(events);
  const inRange = (w: OffWindow) => w.start >= from && w.start < to;
  const longest = (list: OffWindow[]) =>
    list.reduce<OffWindow | null>(
      (best, w) => (!best || w.end - w.start > best.end - best.start ? w : best),
      null,
    );
  const night = longest(shutdowns.filter(inRange));
  if (night) return night;
  return longest(screens.filter((w) => inRange(w) && w.end - w.start >= minMinutes * MINUTE));
}

// ─── First chill ─────────────────────────────────────────────────────────────

export type ChillRule =
  { kind: 'focus'; minutes: number; source: 'timer' | 'logged' } | { kind: 'time'; time: string };

export type FirstChill =
  | { status: 'noData' }
  | { status: 'notYet'; utilityAt: number | null }
  | {
      status: 'earned' | 'slip';
      at: number;
      app: string;
      rule: ChillRule;
      /** Phone-on for a call or hotspot before it: shown, not judged. */
      utilityAt: number | null;
    };

export type DayInput = {
  day: Day;
  config: DayConfig;
  /** Raw events from at least 6 hours before the day starts until now. */
  events: TrackingEvent[];
  rules: Map<string, AppClass>;
  /** Focus sessions overlapping the day. */
  focus: FocusSession[];
  now: number;
};

export type ChillSettings = { focusMinutesBeforeChill: number; earnedAfterTime: string };

/** Junk app use that started inside the day (a use from 3:59 AM belongs to yesterday). */
export function junkUses({ day, config, events, rules, now }: DayInput): AppUse[] {
  const { start, end } = dayWindow(day, config);
  return appUses(events, now).filter(
    (u) => classOf(u.app, rules) === 'junk' && u.start >= start && u.start < end,
  );
}

/**
 * The first Junk app use of the day and whether it was earned. Utility (calls, hotspot) is
 * never chill: it's reported so the card can show it without judging it.
 *
 * Earned when the focus done before it (sessions that ended before it, timer or retro log)
 * reaches `focusMinutesBeforeChill`. With no focus logged at all that day, it's earned if it
 * came at or after `earnedAfterTime`.
 */
export function firstChill(input: DayInput, settings: ChillSettings): FirstChill {
  const { day, config, events, now } = input;
  const window = dayWindow(day, config);
  const relevant = events.filter((e) => e.ts >= window.start - 6 * HOUR && e.ts <= now);
  if (relevant.length === 0) return { status: 'noData' };

  const utility = utilityWindows(events, now).filter(
    (w) => w.start >= window.start && w.start < window.end,
  );
  const chill = junkUses(input)[0];
  const utilityBefore = (at: number) => utility.find((w) => w.start < at)?.start ?? null;
  if (!chill) return { status: 'notYet', utilityAt: utilityBefore(now) };

  const dayFocus = input.focus.filter((f) => f.end > window.start && f.start < window.end);
  let rule: ChillRule;
  let earned: boolean;
  if (dayFocus.length === 0) {
    rule = { kind: 'time', time: settings.earnedAfterTime };
    earned =
      minutesSinceDayStart(minuteOfDay(chill.start, config.timeZone), config.boundaryHour) >=
      minutesSinceDayStart(parseTimeOfDay(settings.earnedAfterTime), config.boundaryHour);
  } else {
    const before = dayFocus.filter((f) => f.end <= chill.start);
    const minutes = before.reduce((sum, f) => sum + f.minutes, 0);
    rule = {
      kind: 'focus',
      minutes,
      source: before.some((f) => f.source !== 'timer') ? 'logged' : 'timer',
    };
    earned = minutes >= settings.focusMinutesBeforeChill;
  }
  return {
    status: earned ? 'earned' : 'slip',
    at: chill.start,
    app: chill.app,
    rule,
    utilityAt: utilityBefore(chill.start),
  };
}

// ─── Timeline ────────────────────────────────────────────────────────────────

export type SegmentKind = 'off' | 'work' | 'junk' | 'other' | 'later';
export type Segment = { kind: SegmentKind; start: number; end: number };

const PRIORITY: SegmentKind[] = ['junk', 'work', 'other'];

/** An off gap shorter than this (the moment between two apps) folds into the segment before it. */
const MIN_SEGMENT_MS = 60_000;

/**
 * The day so far as segments: work (focus sessions), Junk app use, other apps in use, and off
 * (screen off, switched off or just not used); the rest of the day after `now` is 'later'.
 * "Other" is only time an app was actually open, so Junk + Other is roughly screen time.
 * Overlaps resolve junk > work > other.
 */
export function timeline(input: DayInput): Segment[] {
  const { day, config, now } = input;
  const window = dayWindow(day, config);
  const until = Math.min(Math.max(now, window.start), window.end);

  const uses = appUses(input.events, now);
  const layers: Record<string, Interval[]> = {
    junk: junkUses(input),
    work: input.focus,
    other: uses.filter((u) => classOf(u.app, input.rules) !== 'junk'),
  };

  const cuts = new Set([window.start, until]);
  for (const list of Object.values(layers)) {
    for (const i of list) {
      if (i.end > window.start && i.start < until) {
        cuts.add(Math.max(i.start, window.start));
        cuts.add(Math.min(i.end, until));
      }
    }
  }
  const points = [...cuts].sort((a, b) => a - b);
  const segments: Segment[] = [];
  for (let k = 0; k < points.length - 1; k++) {
    const [start, end] = [points[k], points[k + 1]];
    if (end <= start) continue;
    const mid = (start + end) / 2;
    const kind =
      PRIORITY.find((p) => layers[p].some((i) => i.start <= mid && i.end > mid)) ?? 'off';
    const last = segments[segments.length - 1];
    if (last?.kind === kind && last.end === start) last.end = end;
    else segments.push({ kind, start, end });
  }
  if (until < window.end) segments.push({ kind: 'later', start: until, end: window.end });
  return mergeSlivers(segments);
}

/**
 * Folds sub-minute off gaps into the segment before them so a busy day stays a readable bar.
 * App time is never dropped, however short: a 30-second Instagram check still counts.
 */
function mergeSlivers(segments: Segment[]): Segment[] {
  const merged: Segment[] = [];
  for (const segment of segments) {
    const last = merged[merged.length - 1];
    if (last && segment.kind === 'off' && segment.end - segment.start < MIN_SEGMENT_MS) {
      last.end = segment.end;
    } else if (last && last.kind === segment.kind) {
      last.end = segment.end;
    } else {
      merged.push({ ...segment });
    }
  }
  return merged;
}

// ─── Chill credit ────────────────────────────────────────────────────────────

/** Minutes: credit earned from focus, Junk outside the Free block (spent), Junk inside it (not counted). */
export type ChillCredit = { earned: number; spent: number; balance: number; insideFree: number };

function overlapMs(a: Interval, list: Interval[]) {
  return list.reduce(
    (sum, b) => sum + Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start)),
    0,
  );
}

/**
 * Minutes of entertainment credit: +`perFocusHour` per hour of focus, minus Junk time outside
 * the Free block. Shown, never enforced, and it can go negative.
 */
export function chillCredit(
  input: DayInput,
  { perFocusHour, freeBlock }: { perFocusHour: number; freeBlock: { start: string; end: string } },
): ChillCredit {
  const window = dayWindow(input.day, input.config);
  const focusMinutes = input.focus
    .filter((f) => f.end > window.start && f.start < window.end)
    .reduce((sum, f) => sum + f.minutes, 0);
  const free = rangeInDay(input.day, freeBlock, input.config);
  const junk = junkUses(input);
  const freeMs = junk.reduce((sum, u) => sum + overlapMs(u, free), 0);
  const spentMs = junk.reduce((sum, u) => sum + (u.end - u.start), 0) - freeMs;
  const earned = Math.round((focusMinutes * perFocusHour) / 60);
  const spent = Math.round(spentMs / MINUTE);
  return { earned, spent, balance: earned - spent, insideFree: Math.round(freeMs / MINUTE) };
}

// ─── Auto-checks ─────────────────────────────────────────────────────────────

export type Verdict = 'kept' | 'missed' | null;

/**
 * "Phone off by <bedtime>" for `day`: kept if the night's off window began by bedtime, missed
 * if it began later or the phone was used after bedtime. Null until it can be decided.
 */
export function bedtimeVerdict(
  events: TrackingEvent[],
  day: Day,
  config: DayConfig,
  {
    bedtime,
    overnightMinMinutes,
    now,
  }: { bedtime: string; overnightMinMinutes: number; now: number },
): Verdict {
  const deadline = endOfDayTime(day, bedtime, config);
  if (now < deadline) return null;
  const night = overnightOff(events, addDays(day, 1), config, overnightMinMinutes);
  if (night && night.start <= now) return night.start <= deadline ? 'kept' : 'missed';
  const usedAfter = normalizeEvents(events).some(
    (e) =>
      e.ts > deadline &&
      e.ts <= now &&
      (e.kind === 'app_fg' || e.kind === 'unlock' || e.kind === 'screen_on'),
  );
  return usedAfter ? 'missed' : null;
}

/** "Phone off until work is done": the First chill verdict; a day with no chill at all is kept. */
export function offUntilWorkVerdict(chill: FirstChill, dayOver: boolean): Verdict {
  if (chill.status === 'earned') return 'kept';
  if (chill.status === 'slip') return 'missed';
  if (chill.status === 'notYet' && dayOver) return 'kept';
  return null;
}

// ─── App time ────────────────────────────────────────────────────────────────

/** Minutes in front per app within [from, to), most used first. */
export function appMinutes(events: TrackingEvent[], from: number, to: number, now: number) {
  const totals = new Map<string, number>();
  for (const u of appUses(events, now)) {
    const ms = Math.min(u.end, to) - Math.max(u.start, from);
    if (ms > 0) totals.set(u.app, (totals.get(u.app) ?? 0) + ms);
  }
  return [...totals]
    .map(([app, ms]) => ({ app, minutes: Math.round(ms / MINUTE) }))
    .sort((a, b) => b.minutes - a.minutes);
}

// ─── "Worked before phone-on?" ───────────────────────────────────────────────

/**
 * When to ask "Phone was off until …. Worked before this?": the phone-on time, or null when
 * there's nothing to ask. Not asked once First chill is decided, once any focus session
 * (timer, retro or past) overlaps the night's phone-off window, or after "No, not today".
 */
export function retroPromptAt({
  night,
  focus,
  chill,
  dismissed,
  dayStart,
  now,
}: {
  night: OffWindow | null;
  focus: FocusSession[];
  chill: FirstChill;
  dismissed: boolean;
  dayStart: number;
  now: number;
}): number | null {
  if (!night || dismissed) return null;
  if (chill.status === 'earned' || chill.status === 'slip') return null;
  if (night.end <= dayStart || night.end > now) return null;
  const covered = focus.some((f) => f.start < night.end && f.end > night.start);
  return covered ? null : night.end;
}
