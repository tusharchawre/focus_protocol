// One finished day's numbers, worked out once and shared by every screen that shows it: the
// Activity sheet's averages and the Review's week read the same cache. Keyed on the day's events
// array, which loadTrackingDays hands back unchanged while nothing in the day changed.

import { sameForDerivation, type Settings } from '@/settings/model';

import type { DayInput, Interval } from './derive';
import { focusWindows } from './focus';
import {
  type DayStats,
  dayStats,
  hourBars,
  type JunkBucket,
  junkBuckets,
  leadIns,
} from './report';
import type { TrackingEvent } from './types';

/** How the day's Junk came: sessions by length and what led into them (Session Profile). */
export type DayProfile = { buckets: JunkBucket[]; leads: { app: string; count: number }[] };

type Entry<T> = {
  sig: string;
  settings: Settings;
  rules: DayInput['rules'];
  browsers: DayInput['browsers'];
  value: T;
};

// One cache per piece, so each screen pays only for what it shows: the Activity sheet wants
// stats and Unconfirmed windows, the Review stats, heatmap rows and Session Profile.
const statsCache = new WeakMap<TrackingEvent[], Entry<DayStats>>();
const unconfirmedCache = new WeakMap<TrackingEvent[], Entry<Interval[]>>();
const heatCache = new WeakMap<TrackingEvent[], Entry<number[]>>();
const profileCache = new WeakMap<TrackingEvent[], Entry<DayProfile>>();

/** Everything besides the events that changes a day's numbers. */
function daySig(input: DayInput) {
  return [
    input.day,
    input.now,
    input.dayType ?? 'normal',
    ...input.focus.map((f) => `${f.start}-${f.end}-${f.minutes}-${f.source}`),
    ...(input.confirmations ?? []).map((c) => c.id),
    input.junkGraceMin ?? 0,
    ...(input.overrides ?? []).map((o) => `${o.app}@${o.start}`),
    input.junkReason ?? '',
  ].join('|');
}

function fresh(entry: Entry<unknown> | undefined, input: DayInput, settings: Settings) {
  return (
    entry !== undefined &&
    entry.sig === daySig(input) &&
    sameForDerivation(entry.settings, settings) &&
    entry.rules === input.rules &&
    entry.browsers === input.browsers
  );
}

function cached<T>(
  cache: WeakMap<TrackingEvent[], Entry<T>>,
  input: DayInput,
  settings: Settings,
  compute: () => T,
): T {
  const entry = cache.get(input.events);
  if (fresh(entry, input, settings)) return entry!.value;
  const value = compute();
  cache.set(input.events, {
    sig: daySig(input),
    settings,
    rules: input.rules,
    browsers: input.browsers,
    value,
  });
  return value;
}

const caches = {
  stats: statsCache,
  unconfirmed: unconfirmedCache,
  heat: heatCache,
  profile: profileCache,
} as const;

/** Whether this day (as it is now) has every one of `pieces` cached. */
export function hasCached(
  input: DayInput,
  settings: Settings,
  pieces: readonly (keyof typeof caches)[],
) {
  return pieces.every((p) => fresh(caches[p].get(input.events) as Entry<unknown> | undefined, input, settings));
}

/** Whether this day (as it is now) has its stats cached, and its Unconfirmed windows if asked. */
export function isDayDerived(input: DayInput, settings: Settings, withUnconfirmed = false) {
  return hasCached(input, settings, withUnconfirmed ? ['stats', 'unconfirmed'] : ['stats']);
}

/** One day's stats; from the cache when unchanged. */
export function cachedStats(input: DayInput, settings: Settings): DayStats {
  return cached(statsCache, input, settings, () => dayStats(input, settings));
}

/** One day's unanswered work-block idle windows; from the cache when unchanged. */
export function cachedUnconfirmed(input: DayInput, settings: Settings): Interval[] {
  return cached(unconfirmedCache, input, settings, () => focusWindows(input, settings).unconfirmed);
}

/** Junk minutes per hour from the day's start (a heatmap row); from the cache when unchanged. */
export function cachedHeat(input: DayInput, settings: Settings): number[] {
  return cached(heatCache, input, settings, () => hourBars(input).map((b) => b.junk));
}

/** One day's Junk sessions by length and their lead-ins; from the cache when unchanged. */
export function cachedProfile(input: DayInput, settings: Settings): DayProfile {
  return cached(profileCache, input, settings, () => ({
    buckets: junkBuckets(input),
    leads: leadIns(input),
  }));
}

/** Dev only: a derivation this slow gets a console warning (it runs on the JS thread). */
const SLOW_DERIVE_MS = 30;
export function timed<T>(label: string, work: () => T): T {
  if (!__DEV__) return work();
  const started = Date.now();
  const value = work();
  const took = Date.now() - started;
  if (took > SLOW_DERIVE_MS) console.warn(`${label} took ${took}ms`);
  return value;
}
