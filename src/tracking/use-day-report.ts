import { useEffect, useState } from 'react';

import type { DbTopic } from '@/db/events';
import { getAppInfos, getCachedAppNames } from '@/db/repos/tracking';
import { useDbQuery } from '@/db/use-db-query';
import { useNow } from '@/hooks/use-now';
import { useToday } from '@/hooks/use-today';
import { useSettings } from '@/settings/provider';
import { sameForDerivation, type Settings } from '@/settings/model';
import { addDays, type Day } from '@/time';

import {
  chillCredit,
  type ChillCredit,
  type DayInput,
  dayWindow,
  type Interval,
  retroPromptAt,
  utilityWindows,
  type Wake,
  wakeFor,
} from './derive';
import { focusWindows, type FocusWindows, restSuggestion } from './focus';
import { loadTrackingDays } from './load';
import type { TrackingEvent } from './types';
import { readSnapshot, saveSnapshot } from './snapshot';
import { useTracking } from './provider';
import {
  asOfSameTime,
  type Averages,
  averages,
  type DayStats,
  dayStats,
  earlyJunkCost,
  type HourBar,
  hourBars,
} from './report';

/** Days of history: 14 for the before/after comparison; the first 7 make the averages. */
const HISTORY_DAYS = 14;
const AVERAGE_DAYS = 7;

/** Today changes with tracking, focus logs, answers, reasons, settings and focus flags on habits. */
const TODAY_TOPICS: DbTopic[] = [
  'tracking',
  'sessions',
  'answers',
  'reasons',
  'settings',
  'habits',
];
/** Yesterday changes with tracking, answers or settings (and on return to the app). */
const HISTORY_TOPICS: DbTopic[] = ['tracking', 'answers', 'settings', 'habits'];
/** Days before yesterday: their events are final, so only tag or Not Junk changes ('history'). */
const OLDER_TOPICS: DbTopic[] = ['history', 'answers', 'settings', 'habits'];
/** Days back whose unanswered windows the Activity sheet lists. */
const UNANSWERED_DAYS = 7;

export type DayReport =
  | { status: 'loading' }
  /** No phone tracking here (iPhone, Expo Go): only focus is known. */
  | { status: 'unavailable'; focus: number }
  | { status: 'permission' }
  | {
      status: 'ready';
      today: DayInput;
      stats: DayStats;
      /**
       * Today's numbers as a judged day, even when it's marked sick or off: the
       * verdict the Activity sheet's top card shows the moment you swipe back to Judged.
       */
      judged: DayStats;
      bars: HourBar[];
      /** The 7 days before today, whole days (first-junk time, the table). */
      avg: Averages;
      /** The same 7 days up to the time of day it is now: what today's totals compare with. */
      avgSoFar: Averages;
      /** The 14 days before today, newest first; empty until loaded. */
      history: { input: DayInput; stats: DayStats }[];
      /** Today's work-block idle windows: unanswered, answered, Off. */
      windows: FocusWindows;
      /** Unanswered windows on the 7 days before today, newest first. */
      pastUnconfirmed: { day: Day; window: Interval }[];
      /** Idle minutes when today looks like a day off (the suggestion), else null. */
      restIdle: number | null;
      /** Junk minutes per hour for the 7 days before today, newest first (the heatmap). */
      heat: number[][];
      earlyCost: ReturnType<typeof earlyJunkCost>;
      credit: ChillCredit;
      /** Last night's idle stretch, ending at waking; null when sleepless or not yet up. */
      night: Interval | null;
      utility: ReturnType<typeof utilityWindows>;
      /** Retro Focus ("Phone off until …"): the wake time, or null when there's nothing to ask. */
      retroAt: number | null;
    };

/** Everything Today and the day report show, derived from stored events. */
export function useDayReport(): DayReport {
  const settings = useSettings();
  const today = useToday();
  const now = useNow();
  const { source, permitted } = useTracking();

  // Today on its own: small and quick, so a focus log or sync shows straight away.
  const todayLoaded = useDbQuery(
    `report-today:${source.device}:${today}`,
    (db) => loadTrackingDays(db, source, settings, [today], Date.now()),
    TODAY_TOPICS,
  );
  // Two weeks back, in two parts. Yesterday can still get events from a sync (until 14h after
  // it ends); older days can't, so a routine sync reloads one day, not fourteen. The older
  // part waits for today's load, so Today's own numbers aren't queued behind it at launch.
  const recentLoaded = useDbQuery(
    `report-recent:${source.device}:${today}`,
    (db) => loadTrackingDays(db, source, settings, [addDays(today, -1)], Date.now()),
    HISTORY_TOPICS,
  );
  // The older part loads once launch has settled (today in, a moment of idle), so Habits and
  // Today's other reads aren't queued behind it on the one connection.
  const [olderReady, setOlderReady] = useState(olderAllowed);
  const todayIn = todayLoaded !== undefined;
  useEffect(() => {
    if (!todayIn || olderReady) return;
    let idle: number | undefined;
    const timer = setTimeout(() => {
      idle = requestIdleCallback(() => {
        olderAllowed = true;
        setOlderReady(true);
      });
    }, OLDER_AFTER_MS);
    return () => {
      clearTimeout(timer);
      if (idle !== undefined) cancelIdleCallback(idle);
    };
  }, [todayIn, olderReady]);
  const olderLoaded = useDbQuery(
    `report-older:${source.device}:${today}:${olderReady ? 'go' : 'wait'}`,
    (db) =>
      olderReady
        ? loadTrackingDays(
            db,
            source,
            settings,
            Array.from({ length: HISTORY_DAYS - 1 }, (_, i) => addDays(today, -(i + 2))),
            Date.now(),
          )
        : Promise.resolve(NO_DAYS),
    OLDER_TOPICS,
  );
  const historyLoaded = joinDays(recentLoaded, olderLoaded);

  // Each earlier day is derived in its own idle moment (tens of ms each on a phone), so a cold
  // start never blocks taps for the whole two weeks; until all are in, the last complete
  // history (or none) stands.
  const [, setDerivedFor] = useState<DayInput[] | null>(null);
  useEffect(() => {
    if (!historyLoaded) return;
    let cancelled = false;
    let idle: number | undefined;
    const step = () => {
      if (cancelled) return;
      const next = historyLoaded.find((d) => !isDayDerived(d, settings));
      if (!next) {
        setDerivedFor(historyLoaded);
        return;
      }
      deriveDay(next, settings);
      idle = requestIdleCallback(step);
    };
    idle = requestIdleCallback(step);
    return () => {
      cancelled = true;
      if (idle !== undefined) cancelIdleCallback(idle);
    };
  }, [historyLoaded, settings]);
  const historyDerived = deriveHistory(completeHistory(historyLoaded, settings), settings);

  if (!todayLoaded) {
    // First frames after launch: what Today showed last time, until the database answers.
    const last =
      source.available && permitted !== false ? readSnapshot<Ready>(source.device, today) : null;
    return last ?? { status: 'loading' };
  }
  if (!source.available) {
    return {
      status: 'unavailable',
      focus: todayLoaded[0].focus.reduce((sum, f) => sum + f.minutes, 0),
    };
  }
  if (permitted === false) return { status: 'permission' };
  return deriveToday(todayLoaded[0], now, settings, source.device, historyDerived);
}

// ─── Shared derivations ──────────────────────────────────────────────────────
// Today and the Activity sheet read the same loaded days (the query cache hands both the same
// arrays), so everything derived from them is computed once and reused by whichever screen
// asks second.

type HistoryDerived = {
  history: { input: DayInput; stats: DayStats }[];
  avg: Averages;
  earlyCost: ReturnType<typeof earlyJunkCost>;
  heat: number[][];
  pastUnconfirmed: { day: Day; window: Interval }[];
};

const NO_DAYS: DayInput[] = [];
/** Once launch has settled the older history may load: for every screen, for the session. */
let olderAllowed = false;
const OLDER_AFTER_MS = 600;
/** The last history whose every day was derived (shown while a new one derives). */
let lastCompleteHistory: DayInput[] | null = null;
const historyCache = new WeakMap<DayInput[], { settings: Settings; value: HistoryDerived }>();

type DayDerived = { stats: DayStats; unconfirmed: Interval[]; heat: number[] };
/** Per earlier day, keyed on its events (the same array across reloads while unchanged). */
const dayCache = new WeakMap<
  TrackingEvent[],
  {
    sig: string;
    settings: Settings;
    rules: DayInput['rules'];
    browsers: DayInput['browsers'];
    value: DayDerived;
  }
>();

/**
 * One earlier day's stats, windows and Junk per hour. A reload after an answer changes one day
 * at most; the other days come from the cache.
 */
/** The loaded history once every day of it is derived, else the last one that was. */
function completeHistory(loaded: DayInput[] | undefined, settings: Settings) {
  if (loaded && loaded.every((d) => isDayDerived(d, settings))) lastCompleteHistory = loaded;
  return lastCompleteHistory ?? NO_DAYS;
}

/** Whether `deriveDay` has this day (as it is now) cached already. */
function isDayDerived(input: DayInput, settings: Settings) {
  const cached = dayCache.get(input.events);
  return (
    cached !== undefined &&
    cached.sig === daySig(input) &&
    sameForDerivation(cached.settings, settings) &&
    cached.rules === input.rules &&
    cached.browsers === input.browsers
  );
}

function daySig(input: DayInput) {
  return [
    input.day,
    input.now,
    input.dayType ?? 'normal',
    ...input.focus.map((f) => `${f.start}-${f.end}-${f.minutes}-${f.source}`),
    ...(input.confirmations ?? []).map((c) => c.id),
    input.junkGraceMin ?? 0,
    ...(input.overrides ?? []).map((o) => `${o.app}@${o.start}`),
  ].join('|');
}

function deriveDay(input: DayInput, settings: Settings): DayDerived {
  const sig = daySig(input);
  const cached = dayCache.get(input.events);
  if (
    cached?.sig === sig &&
    sameForDerivation(cached.settings, settings) &&
    cached.rules === input.rules &&
    cached.browsers === input.browsers
  ) {
    return cached.value;
  }
  const value = {
    stats: dayStats(input, settings),
    unconfirmed: focusWindows(input, settings).unconfirmed,
    heat: hourBars(input).map((b) => b.junk),
  };
  dayCache.set(input.events, {
    sig,
    settings,
    rules: input.rules,
    browsers: input.browsers,
    value,
  });
  return value;
}

/** Dev only: a derivation this slow gets a console warning (it runs on the JS thread). */
const SLOW_DERIVE_MS = 30;
function timed<T>(label: string, work: () => T): T {
  if (!__DEV__) return work();
  const started = Date.now();
  const value = work();
  const took = Date.now() - started;
  if (took > SLOW_DERIVE_MS) console.warn(`${label} took ${took}ms`);
  return value;
}

/** Yesterday + older days as one list, the same array while neither part changed. */
let joined: { recent: DayInput[]; older: DayInput[]; days: DayInput[] } | null = null;
function joinDays(recent: DayInput[] | undefined, older: DayInput[] | undefined) {
  if (!recent || !older) return undefined;
  if (joined?.recent !== recent || joined.older !== older) {
    joined = { recent, older, days: [...recent, ...older] };
  }
  return joined.days;
}

function deriveHistory(days: DayInput[], settings: Settings): HistoryDerived {
  const cached = historyCache.get(days);
  if (cached && sameForDerivation(cached.settings, settings)) return cached.value;
  return timed('deriveHistory', () => computeHistory(days, settings));
}

function computeHistory(days: DayInput[], settings: Settings): HistoryDerived {
  const derived = days.map((input) => deriveDay(input, settings));
  const history = days.map((input, i) => ({ input, stats: derived[i].stats }));
  const pastUnconfirmed = days
    .slice(0, UNANSWERED_DAYS)
    .flatMap((input, i) => derived[i].unconfirmed.map((window) => ({ day: input.day, window })));
  const value = {
    pastUnconfirmed,
    history,
    avg: averages(history.slice(0, AVERAGE_DAYS).map((h) => h.stats)),
    earlyCost: earlyJunkCost(
      history.map((h) => h.stats),
      settings.earnedAfterWakeMin,
    ),
    heat: derived.slice(0, AVERAGE_DAYS).map((d) => d.heat),
  };
  historyCache.set(days, { settings, value });
  return value;
}

const soFarCache = new WeakMap<
  HistoryDerived,
  { key: string; settings: Settings; value: Averages }
>();

/** The last 7 days up to the time of day it is now; recomputed once a minute at most. */
function averageSoFar(derived: HistoryDerived, today: DayInput, settings: Settings): Averages {
  const key = `${today.day}|${Math.floor(today.now / 60_000)}`;
  const cached = soFarCache.get(derived);
  if (cached?.key === key && sameForDerivation(cached.settings, settings)) return cached.value;
  const value = averages(
    derived.history
      .slice(0, AVERAGE_DAYS)
      .map((h) => dayStats(asOfSameTime(h.input, today), settings)),
  );
  soFarCache.set(derived, { key, settings, value });
  return value;
}

type Ready = Extract<DayReport, { status: 'ready' }>;

const todayCache = new WeakMap<
  DayInput,
  { now: number; settings: Settings; history: HistoryDerived; value: Ready }
>();

/**
 * Today's report, worked out once per minute (the clock's resolution) and shared: Today and
 * the Activity sheet get the very same object, so charts given its arrays don't redraw.
 */
function deriveToday(
  loaded: DayInput,
  clock: number,
  settings: Settings,
  device: string,
  historyDerived: HistoryDerived,
): Ready {
  const now = Math.max(clock, loaded.now);
  const cached = todayCache.get(loaded);
  if (
    cached &&
    Math.floor(cached.now / 60_000) === Math.floor(now / 60_000) &&
    cached.settings === settings &&
    cached.history === historyDerived
  ) {
    return cached.value;
  }
  return timed('deriveToday', () => computeToday(loaded, now, settings, device, historyDerived));
}

function computeToday(
  loaded: DayInput,
  now: number,
  settings: Settings,
  device: string,
  historyDerived: HistoryDerived,
): Ready {
  const todayInput = lockWake({ ...loaded, now }, device, settings);
  const stats = dayStats(todayInput, settings);
  const window = dayWindow(loaded.day, todayInput.config);
  const night = stats.wake.status === 'awake' ? stats.wake.sleep : null;
  const windows = focusWindows(todayInput, settings);
  const normal = (todayInput.dayType ?? 'normal') === 'normal';
  const value: Ready = {
    status: 'ready',
    today: todayInput,
    stats,
    judged: normal ? stats : dayStats({ ...todayInput, dayType: 'normal' }, settings),
    bars: hourBars(todayInput, stats.wake.status === 'awake' ? stats.wake.at : null, windows),
    windows,
    pastUnconfirmed: historyDerived.pastUnconfirmed,
    restIdle:
      settings.restSuggestDismissedDay === loaded.day ? null : restSuggestion(todayInput, settings),
    avg: historyDerived.avg,
    avgSoFar: averageSoFar(historyDerived, todayInput, settings),
    history: historyDerived.history,
    heat: historyDerived.heat,
    earlyCost: historyDerived.earlyCost,
    credit: chillCredit(todayInput, {
      perFocusHour: settings.chillCreditPerFocusHour,
      freeBlock: settings.freeBlock,
    }),
    night,
    utility: utilityWindows(todayInput.events, todayInput.now).filter(
      (w) => w.start >= window.start && w.start < window.end,
    ),
    retroAt: retroPromptAt({
      night,
      focus: todayInput.focus,
      chill: stats.chill,
      // Nothing is asked on a sick day or a day off.
      dismissed: settings.retroPromptDismissedDay === loaded.day || !normal,
      dayStart: window.start,
      now: todayInput.now,
    }),
  };
  todayCache.set(loaded, { now, settings, history: historyDerived, value });
  return value;
}

/** Keeps Today's snapshot current, for an instant first frame on the next launch. */
export function useSaveTodaySnapshot(report: DayReport) {
  const { source } = useTracking();
  useEffect(() => {
    if (report.status === 'ready') saveSnapshot(source.device, report);
  }, [report, source.device]);
}

/** Wakes that can no longer change, per device, day and the settings that decide them. */
const settledWakes = new Map<string, Wake>();

/**
 * Today's input with its wake locked in once settled (past the sleep window, up and about),
 * so later events can't move it and it isn't searched for again on every render.
 */
function lockWake(input: DayInput, device: string, settings: Settings): DayInput {
  const key = wakeKey(device, input.day, settings);
  const locked = settledWakes.get(key);
  if (locked) return { ...input, wake: locked };
  const wake = wakeFor(input, settings);
  if (wake.settled) settledWakes.set(key, wake);
  return { ...input, wake };
}

function wakeKey(device: string, day: Day, s: Settings) {
  return [
    device,
    day,
    s.timeZone,
    s.dayBoundaryHour,
    s.overnightMinMinutes,
    s.glanceMaxMinutes,
    s.sleepWindow.start,
    s.sleepWindow.end,
    s.wakeTarget,
  ].join('|');
}

/**
 * App labels for these packages. All cached labels load once (no icons) and are shared by every
 * screen, so names show on the first frame; only packages never seen before ask the phone.
 * Unknown packages fall back to a readable part of their name.
 */
export function useAppNames(packages: string[]): Map<string, string> {
  const { source } = useTracking();
  const cached = useDbQuery(
    `app-names:${source.device}`,
    async (db) => (source.available ? getCachedAppNames(db) : null),
    ['tracking'],
  );
  const missing = cached
    ? [...new Set(packages)]
        .filter((p) => !cached.known.has(p))
        .sort()
        .join(',')
    : '';
  const fetched = useDbQuery(
    `app-names-new:${source.device}:${missing}`,
    async (db) => {
      if (!missing) return EMPTY;
      const infos = await getAppInfos(db, source, missing.split(','));
      return new Map([...infos].map(([pkg, info]) => [pkg, info.name]));
    },
    ['tracking'],
  );
  if (!cached) return EMPTY;
  return fetched && fetched.size > 0 ? new Map([...cached.names, ...fetched]) : cached.names;
}

const EMPTY = new Map<string, string>();
