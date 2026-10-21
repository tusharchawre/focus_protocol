// Everything Today shows about the phone, derived from raw events. Pure functions: nothing
// here is stored, and every function takes `now` so tests can pin time.

import type { FocusSession } from '@/db/repos/sessions';
import {
  addDays,
  type Day,
  type DayConfig,
  minutesSinceDayStart,
  parseTimeOfDay,
  timestampAt,
} from '@/time';

import { classOf } from './apps';
import type { Confirmation, DayType } from './focus';
import { wouldSlip } from './slip-rule';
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

// Every derivation starts from the same event arrays, so sorting and pairing them is cached
// per array (and per `now`), instead of redone by each function on every render.
const normalized = new WeakMap<TrackingEvent[], TrackingEvent[]>();
const usesCache = new WeakMap<TrackingEvent[], Map<number, AppUse[]>>();

/** Sorted by time and deduplicated: sources may deliver events late, twice or out of order. */
export function normalizeEvents(events: TrackingEvent[]): TrackingEvent[] {
  const cached = normalized.get(events);
  if (cached) return cached;
  const result = sortAndDedupe(events);
  normalized.set(events, result);
  normalized.set(result, result);
  return result;
}

function sortAndDedupe(events: TrackingEvent[]): TrackingEvent[] {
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
  let byNow = usesCache.get(events);
  if (!byNow) usesCache.set(events, (byNow = new Map()));
  const cached = byNow.get(now);
  if (cached) return cached;
  const result = pairUses(events, now);
  if (byNow.size > 4) byNow.clear();
  byNow.set(now, result);
  return result;
}

function pairUses(events: TrackingEvent[], now: number): AppUse[] {
  const uses: AppUse[] = [];
  let open: { app: string; start: number } | null = null;
  let lastTs = 0;
  const close = (end: number) => {
    if (open && end > open.start) uses.push({ app: open.app, start: open.start, end });
    open = null;
  };
  for (const e of normalizeEvents(events)) {
    if (e.ts > now) break;
    // A startup without a shutdown before it (battery died): the app ended by the last event.
    if (e.kind === 'startup') close(lastTs);
    lastTs = e.ts;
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

// ─── Sleep and wake ──────────────────────────────────────────────────────────

export type SleepSettings = {
  /** An idle stretch at least this long that overlaps the sleep window is the night. */
  overnightMinMinutes: number;
  /** Phone use shorter than this (a glance at a notification) doesn't end an idle stretch. */
  glanceMaxMinutes: number;
  /** The night's idle stretch must overlap this window ('00:00'–'08:00'). */
  sleepWindow: { start: string; end: string };
  /** Assumed wake time on a sleepless day. */
  wakeTarget: string;
};

/**
 * When the day really started.
 * - awake: the end of the night's idle stretch. Until `settled`, a later, longer stretch
 *   can still replace it (up at 05:00, back to sleep 06:30–11:00 moves it to 11:00).
 * - sleepless: no idle stretch long enough overlapped the sleep window; `at` is the wake
 *   target, assumed.
 * - pending: the night isn't over yet.
 */
export type Wake =
  | { status: 'awake'; at: number; sleep: Interval; settled: boolean }
  | { status: 'sleepless'; at: number; settled: true }
  | { status: 'pending'; settled: false };

/** The sleep window that leads into `day` (00:00–08:00 on the morning the day starts). */
export function sleepWindowFor(
  day: Day,
  range: { start: string; end: string },
  config: DayConfig,
): Interval {
  const startMin = parseTimeOfDay(range.start);
  const endMin = parseTimeOfDay(range.end);
  // timestampAt puts times before the boundary on the next date, so step back a day for them.
  const end =
    endMin < config.boundaryHour * 60
      ? timestampAt(addDays(day, -1), range.end, config)
      : timestampAt(day, range.end, config);
  return { start: end - ((endMin - startMin + 1440) % 1440 || 1440) * MINUTE, end };
}

/** Earliest event a day needs: enough before the sleep window to see a night that began early. */
export function lookbackStart(day: Day, config: DayConfig, settings: SleepSettings): number {
  const window = sleepWindowFor(day, settings.sleepWindow, config);
  return Math.min(
    dayWindow(day, config).start,
    window.start - settings.overnightMinMinutes * MINUTE - HOUR,
  );
}

/** Screen-on stretches (unlock or screen on → screen off or shutdown); one still on runs to `now`. */
function screenOn(events: TrackingEvent[], now: number): Interval[] {
  const list: Interval[] = [];
  let on: number | null = null;
  for (const e of normalizeEvents(events)) {
    if (e.ts > now) break;
    if ((e.kind === 'screen_on' || e.kind === 'unlock') && on === null) on = e.ts;
    if ((e.kind === 'screen_off' || e.kind === 'shutdown') && on !== null) {
      if (e.ts > on) list.push({ start: on, end: e.ts });
      on = null;
    }
  }
  if (on !== null && now > on) list.push({ start: on, end: now });
  return list;
}

/** When the phone in hand now was picked up (the screen came on), or null if it's off. */
export function pickedUpAt(events: TrackingEvent[], now: number): number | null {
  const last = screenOn(events, now).at(-1);
  return last && last.end >= now ? last.start : null;
}

/** This app's package: time in it is logging or checking focus, not using the phone. */
export const OWN_PACKAGE = 'com.tushar.focusprotocol';

/**
 * Apps that don't count against "phone idle" in a work block: this app, and the system shell
 * you pass through to reach it (home screen, status bar, permission prompts).
 */
export function isFocusNeutral(app: string) {
  return (
    app === OWN_PACKAGE ||
    app === 'com.android.systemui' ||
    app.endsWith('.permissioncontroller') ||
    /launcher/i.test(app)
  );
}

/**
 * When the phone was really in use: screen-on and app time merged (gaps under a minute
 * joined), minus glances shorter than `glanceMs`. For finding idle time (the night, Unconfirmed
 * windows); totals still count every second.
 *
 * With `ignoreApp`, uses of those apps don't count, and a screen-on stretch counts only when
 * no app was opened in it (a look at the lock screen); one with apps counts through its apps.
 */
export function phoneActivity(
  events: TrackingEvent[],
  from: number,
  now: number,
  glanceMs: number,
  ignoreApp?: (app: string) => boolean,
) {
  const uses = appUses(events, now);
  const screens = screenOn(events, now);
  const spans = ignoreApp
    ? [
        ...screens.filter((s) => !uses.some((u) => u.start < s.end && u.end > s.start)),
        ...uses.filter((u) => !ignoreApp(u.app)),
      ]
    : [...screens, ...uses];
  spans.sort((a, b) => a.start - b.start);
  const merged: Interval[] = [];
  for (const span of spans) {
    if (span.end <= from) continue;
    const last = merged[merged.length - 1];
    if (last && span.start - last.end < MINUTE) last.end = Math.max(last.end, span.end);
    else merged.push({ start: span.start, end: span.end });
  }
  return merged.filter((i) => i.end - i.start >= glanceMs);
}

/**
 * The night before `day`: the longest finished idle stretch of at least `overnightMinMinutes`
 * that overlaps the sleep window, and the idle stretch running now if it overlaps the window
 * too (still asleep, or it may yet grow longer). No events at all count as idle, so a phone
 * switched off overnight is a night.
 */
export function nightBefore(
  events: TrackingEvent[],
  day: Day,
  config: DayConfig,
  settings: SleepSettings,
  now: number,
) {
  const window = sleepWindowFor(day, settings.sleepWindow, config);
  const from = lookbackStart(day, config, settings);
  const busy = phoneActivity(events, from, now, settings.glanceMaxMinutes * MINUTE);
  const overlaps = (i: Interval) => i.start < window.end && i.end > window.start;
  const gaps: Interval[] = [];
  let idleFrom = from;
  for (const span of busy) {
    if (span.start > idleFrom) gaps.push({ start: idleFrom, end: span.start });
    idleFrom = Math.max(idleFrom, span.end);
  }
  const ongoing = now > idleFrom ? { start: idleFrom, end: now } : null;
  const longest = gaps
    .filter((g) => overlaps(g) && g.end - g.start >= settings.overnightMinMinutes * MINUTE)
    .reduce<Interval | null>(
      (best, g) => (!best || g.end - g.start > best.end - best.start ? g : best),
      null,
    );
  return { window, longest, ongoing: ongoing && overlaps(ongoing) ? ongoing : null };
}

/** Per input (inputs are never changed): First Junk, the tail and the stats all ask. */
const wakes = new WeakMap<DayInput, { settings: SleepSettings; wake: Wake }>();

/** When `day` really started; see `Wake`. A wake locked in by the caller is used as is. */
export function wakeFor(input: DayInput, settings: SleepSettings): Wake {
  if (input.wake) return input.wake;
  const cached = wakes.get(input);
  if (cached?.settings === settings) return cached.wake;
  const wake = findWake(input, settings);
  wakes.set(input, { settings, wake });
  return wake;
}

function findWake(input: DayInput, settings: SleepSettings): Wake {
  const { window, longest, ongoing } = nightBefore(
    input.events,
    input.day,
    input.config,
    settings,
    input.now,
  );
  // Past the window with nothing idle across it, no new night can turn up.
  const settled = input.now >= window.end && !ongoing;
  if (longest) return { status: 'awake', at: longest.end, sleep: longest, settled };
  if (settled) {
    return {
      status: 'sleepless',
      at: timestampAt(input.day, settings.wakeTarget, input.config),
      settled,
    };
  }
  return { status: 'pending', settled: false };
}

/** Junk uses between the day's start and waking: the end of last night, still counted. */
export function tailUses(input: DayInput, settings: SleepSettings): AppUse[] {
  const wake = wakeFor(input, settings);
  if (wake.status !== 'awake') return [];
  return junkUses(input)
    .filter((u) => u.start < wake.at)
    .map((u) => ({ ...u, end: Math.min(u.end, wake.at) }));
}

// ─── First chill ─────────────────────────────────────────────────────────────

export type ChillRule =
  | { kind: 'focus'; minutes: number; source: 'timer' | 'logged' }
  /** No focus logged: earned if it came `afterWakeMin` or more after waking (`wakeAt`). */
  | { kind: 'time'; afterWakeMin: number; wakeAt: number; assumedWake: boolean };

export type FirstChill =
  | { status: 'noData' }
  | { status: 'notYet'; utilityAt: number | null }
  /** A sick day or a day off: the first Junk (if any yet) is shown, never judged. */
  | {
      status: 'excused';
      type: Exclude<DayType, 'normal'>;
      at: number | null;
      app: string | null;
    }
  | {
      status: 'earned' | 'slip';
      at: number;
      app: string;
      rule: ChillRule;
      /** The rule alone says Slip: the reason chips are offered (WORK makes it Earned). */
      wouldSlip: boolean;
      /** The reason picked for it, if any (only asked on a would-be Slip). */
      reason: JunkReason | null;
      /** Phone-on for a call or hotspot before it: shown, not judged. */
      utilityAt: number | null;
    };

/** Why the first Junk came before work was done; WORK counts it as Earned. */
export type JunkReason = 'work' | 'groggy' | 'bored';

export type DayInput = {
  day: Day;
  config: DayConfig;
  /** Raw events from `lookbackStart` (the evening before) until now. */
  events: TrackingEvent[];
  rules: Map<string, AppClass>;
  /**
   * Focus overlapping the day: sessions and answered Unconfirmed windows (source 'confirmed').
   * The one source every number reads (Timeline, stats, credit, verdict).
   */
  focus: FocusSession[];
  now: number;
  /** A settled wake the caller locked in; computed from the events when absent. */
  wake?: Wake;
  /** Answers to the day's Unconfirmed windows that are in force. */
  confirmations?: Confirmation[];
  /** Sick or off: nothing is judged. Normal when absent. */
  dayType?: DayType;
  /** Browsers (app_rule.is_browser): Junk only after `junkGraceMin` continuous minutes. */
  browsers?: ReadonlySet<string>;
  junkGraceMin?: number;
  /** Sessions marked "Not Junk" (junk_override), by app and session start. */
  overrides?: JunkOverride[];
  /** The reason picked for a would-be Slip before the day ended (first_junk_reason). */
  junkReason?: JunkReason | null;
};

/** One Junk session marked Not Junk. */
export type JunkOverride = { app: string; start: number };

export type ChillSettings = SleepSettings & {
  focusMinutesBeforeChill: number;
  /** No focus logged: First Junk is earned this many minutes after waking or later. */
  earnedAfterWakeMin: number;
};

// ─── What counts as Junk ─────────────────────────────────────────────────────

/** Same-app uses under a minute apart are one session (switching screens inside an app). */
const SAME_SESSION_GAP = MINUTE;

/** Same-app uses under a minute apart, merged: what a person would call one session. */
export function mergeSessions(uses: AppUse[]): AppUse[] {
  const sorted = [...uses].sort((a, b) => a.start - b.start);
  const sessions: AppUse[] = [];
  for (const use of sorted) {
    const last = sessions[sessions.length - 1];
    if (last && last.app === use.app && use.start - last.end < SAME_SESSION_GAP) {
      last.end = Math.max(last.end, use.end);
    } else {
      sessions.push({ ...use });
    }
  }
  return sessions;
}

const junkTests = new WeakMap<DayInput, (use: AppUse) => boolean>();

/**
 * Whether an app use counts as Junk: its app is tagged Junk, unless it's a browser session
 * shorter than `junkGraceMin` (a quick lookup: Other apps) or a session marked Not Junk. A
 * browser session that reaches the grace counts as Junk from its start. Session = uses of the
 * same app under a minute apart (other apps in between don't split it), so a use is judged by
 * the whole session it belongs to.
 */
export function junkTest(input: DayInput): (use: AppUse) => boolean {
  const cached = junkTests.get(input);
  if (cached) return cached;
  const { rules, browsers, overrides = [] } = input;
  const grace = (input.junkGraceMin ?? 0) * MINUTE;
  // Per app, so a quick detour (a reply in WhatsApp) doesn't split a Brave session.
  const usesByApp = new Map<string, AppUse[]>();
  for (const u of appUses(input.events, input.now)) {
    if (classOf(u.app, rules) !== 'junk') continue;
    const list = usesByApp.get(u.app) ?? [];
    list.push(u);
    usesByApp.set(u.app, list);
  }
  const sessionsByApp = new Map([...usesByApp].map(([app, uses]) => [app, mergeSessions(uses)]));
  const test = (use: AppUse) => {
    if (classOf(use.app, rules) !== 'junk') return false;
    const session = sessionsByApp
      .get(use.app)
      ?.find((s) => s.start <= use.start && use.start < Math.max(s.end, s.start + 1));
    if (!session) return true;
    if (browsers?.has(use.app) && session.end - session.start < grace) return false;
    const overridden = overrides.some(
      (o) => o.app === use.app && o.start >= session.start - MINUTE && o.start < session.end,
    );
    return !overridden;
  };
  junkTests.set(input, test);
  return test;
}

/** Junk app use that started inside the day (a use from 3:59 AM belongs to yesterday). */
export function junkUses(input: DayInput): AppUse[] {
  const { start, end } = dayWindow(input.day, input.config);
  const isJunk = junkTest(input);
  return appUses(input.events, input.now).filter(
    (u) => u.start >= start && u.start < end && isJunk(u),
  );
}

/**
 * The first Junk app use after waking, and whether it was earned. Junk before waking is last
 * night's tail: counted in the totals, never the first Junk. On a sleepless day it's the first
 * Junk of the day. Utility (calls, hotspot) is never chill: it's reported so the card can show
 * it without judging it.
 *
 * Earned when the focus done before it (sessions that ended before it, timer or retro log)
 * reaches `focusMinutesBeforeChill`. With no focus logged at all that day, it's earned if it
 * came `earnedAfterWakeMin` or more after waking (the wake target on a sleepless day).
 */
export function firstChill(input: DayInput, settings: ChillSettings): FirstChill {
  const { day, config, events, now } = input;
  const window = dayWindow(day, config);
  const from = lookbackStart(day, config, settings);
  if (!events.some((e) => e.ts >= from && e.ts <= now)) return { status: 'noData' };

  const utility = utilityWindows(events, now).filter(
    (w) => w.start >= window.start && w.start < window.end,
  );
  const utilityBefore = (at: number) => utility.find((w) => w.start < at)?.start ?? null;
  const wake = wakeFor(input, settings);
  if (wake.status === 'pending') return { status: 'notYet', utilityAt: utilityBefore(now) };
  const after = wake.status === 'awake' ? wake.at : window.start;
  const chill = junkUses(input).find((u) => u.start >= after);
  const dayType = input.dayType ?? 'normal';
  if (dayType !== 'normal') {
    return { status: 'excused', type: dayType, at: chill?.start ?? null, app: chill?.app ?? null };
  }
  if (!chill) return { status: 'notYet', utilityAt: utilityBefore(now) };

  const dayFocus = input.focus.filter((f) => f.end > window.start && f.start < window.end);
  let rule: ChillRule;
  if (dayFocus.length === 0) {
    rule = {
      kind: 'time',
      afterWakeMin: settings.earnedAfterWakeMin,
      wakeAt: wake.at,
      assumedWake: wake.status === 'sleepless',
    };
  } else {
    const before = dayFocus.filter((f) => f.end <= chill.start);
    rule = {
      kind: 'focus',
      minutes: before.reduce((sum, f) => sum + f.minutes, 0),
      source: before.some((f) => f.source !== 'timer') ? 'logged' : 'timer',
    };
  }
  // The Slip rule (slip-rule.ts, its cases in slip-cases.json). A would-be Slip answered WORK
  // was work after all: Earned. GROGGY, BORED or no answer leave it a Slip.
  const slip = wouldSlip({
    junkStart: chill.start,
    wakeAt: wake.at,
    focus: dayFocus,
    focusMinutesBeforeChill: settings.focusMinutesBeforeChill,
    earnedAfterWakeMin: settings.earnedAfterWakeMin,
  });
  const reason = slip ? (input.junkReason ?? null) : null;
  return {
    status: slip && reason !== 'work' ? 'slip' : 'earned',
    at: chill.start,
    app: chill.app,
    rule,
    wouldSlip: slip,
    reason,
    utilityAt: utilityBefore(chill.start),
  };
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
 * the Free block. Shown, never enforced, and it can go negative, except on a sick day or a
 * day off: no debt then (it floors at 0), though focus still earns.
 *
 * Focus and Junk are the day's elapsed part only, clipped like the day's stats (a session or a
 * use across 04:00 is split between the two days), so credit = earned − the Junk the stats
 * count outside the Free block.
 */
export function chillCredit(
  input: DayInput,
  { perFocusHour, freeBlock }: { perFocusHour: number; freeBlock: { start: string; end: string } },
): ChillCredit {
  const window = dayWindow(input.day, input.config);
  const span = {
    start: window.start,
    end: Math.min(Math.max(input.now, window.start), window.end),
  };
  const clip = (i: Interval) => ({
    start: Math.max(i.start, span.start),
    end: Math.min(i.end, span.end),
  });
  const focusMinutes = input.focus
    .filter((f) => f.end > span.start && f.start < span.end)
    .reduce((sum, f) => {
      const c = clip(f);
      const share = f.end > f.start ? (c.end - c.start) / (f.end - f.start) : 1;
      return sum + (share >= 1 ? f.minutes : Math.round(f.minutes * share));
    }, 0);
  const free = rangeInDay(input.day, freeBlock, input.config);
  const isJunk = junkTest(input);
  const junk = appUses(input.events, input.now)
    .filter((u) => u.end > span.start && u.start < span.end && isJunk(u))
    .map(clip);
  const freeMs = junk.reduce((sum, u) => sum + overlapMs(u, free), 0);
  const spentMs = junk.reduce((sum, u) => sum + (u.end - u.start), 0) - freeMs;
  const earned = Math.round((focusMinutes * perFocusHour) / 60);
  const spent = Math.round(spentMs / MINUTE);
  const balance =
    (input.dayType ?? 'normal') === 'normal' ? earned - spent : Math.max(0, earned - spent);
  return { earned, spent, balance, insideFree: Math.round(freeMs / MINUTE) };
}

// ─── Auto-checks ─────────────────────────────────────────────────────────────

export type Verdict = 'kept' | 'missed' | null;

/**
 * "Phone off by <bedtime>" for `day`: kept if the night's idle stretch began by bedtime, missed
 * if it began later or the phone was really used (not glanced at) after bedtime. Null until it
 * can be decided.
 */
export function bedtimeVerdict(
  events: TrackingEvent[],
  day: Day,
  config: DayConfig,
  { bedtime, now, ...sleep }: SleepSettings & { bedtime: string; now: number },
): Verdict {
  const deadline = endOfDayTime(day, bedtime, config);
  if (now < deadline) return null;
  const { longest, ongoing } = nightBefore(events, addDays(day, 1), config, sleep, now);
  const long = (i: Interval | null) =>
    i && i.end - i.start >= sleep.overnightMinMinutes * MINUTE ? i : null;
  const night = [longest, long(ongoing)]
    .filter((i): i is Interval => i !== null)
    .sort((a, b) => b.end - b.start - (a.end - a.start))[0];
  if (night) return night.start <= deadline ? 'kept' : 'missed';
  const usedAfter = phoneActivity(events, deadline, now, sleep.glanceMaxMinutes * MINUTE).some(
    (i) => i.end > deadline,
  );
  return usedAfter ? 'missed' : null;
}

/**
 * "No Junk until work is done": the First Junk verdict. Earned, or a day that stays Clean, is
 * kept; a Slip is missed. Only Junk is judged: the phone being on means nothing.
 * Earned by the rule is final at once. A would-be Slip waits for the day's end: its reason can
 * change until then (WORK keeps it), and unanswered it's missed. A sick day or a day off gets
 * no verdict.
 */
export function noJunkUntilWorkVerdict(chill: FirstChill, dayOver: boolean): Verdict {
  if (chill.status === 'earned' && !chill.wouldSlip) return 'kept';
  if (!dayOver) return null;
  if (chill.status === 'earned' || chill.status === 'notYet') return 'kept';
  if (chill.status === 'slip') return 'missed';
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

// ─── Retro Focus ─────────────────────────────────────────────────────────────

/**
 * When to offer Retro Focus ("Phone off until 13:40 · log focus before it"): the wake time
 * (the end of the night's idle stretch), or null when there's nothing to ask. Not asked once
 * First Junk is decided, once any focus session (timer, retro or past) overlaps the night, or
 * after "Skip today".
 */
export function retroPromptAt({
  night,
  focus,
  chill,
  dismissed,
  dayStart,
  now,
}: {
  night: Interval | null;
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
