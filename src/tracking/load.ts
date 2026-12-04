import type { SQLiteDatabase } from 'expo-sqlite';

import { loadConfirmations, loadDayMarks } from '@/db/repos/answers';
import { loadJunkOverrides } from '@/db/repos/junk';
import { loadJunkReasons, reasonsInForce } from '@/db/repos/reasons';
import { listFocusSessions } from '@/db/repos/sessions';
import { getAppRules, getBrowserApps, loadEvents } from '@/db/repos/tracking';
import { parseState } from '@/blocker/model';
import { dayConfig, type Settings } from '@/settings/model';
import type { Day } from '@/time';

import { type DayInput, dayWindow, lookbackStart } from './derive';
import { confirmedFocus, dayTypeOf, decisionsInForce, unionFocus } from './focus';
import { isMockSource } from './mock';
import type { AppClass, TrackingEvent, TrackingSource } from './types';

const HOUR = 60 * 60_000;

// Reloads hand back the very same arrays when nothing in them changed, so everything derived
// from them (sorted events, app uses, a day's stats) is found in the caches keyed on them
// instead of worked out again. Events are append-only and unique, so a day's slice with the
// same count and the same first and last timestamps is the same slice.
const MAX_STABLE = 64;
const stableEvents = new Map<string, TrackingEvent[]>();
let stableRules: Map<string, AppClass> | null = null;

function sameEvents(key: string, events: TrackingEvent[]) {
  const last = stableEvents.get(key);
  if (
    last &&
    last.length === events.length &&
    last[0]?.ts === events[0]?.ts &&
    last.at(-1)?.ts === events.at(-1)?.ts
  ) {
    return last;
  }
  stableEvents.delete(key);
  stableEvents.set(key, events);
  if (stableEvents.size > MAX_STABLE) stableEvents.delete(stableEvents.keys().next().value!);
  return events;
}

let stableBrowsers: Set<string> | null = null;
function sameBrowsers(browsers: Set<string>) {
  const last = stableBrowsers;
  if (last && last.size === browsers.size && [...browsers].every((b) => last.has(b))) return last;
  stableBrowsers = browsers;
  return browsers;
}

let stableSites: string[] | null = null;
function sameSites(sites: string[]) {
  const last = stableSites;
  if (last && last.length === sites.length && sites.every((site, i) => last[i] === site)) {
    return last;
  }
  stableSites = sites;
  return sites;
}

function sameRules(rules: Map<string, AppClass>) {
  const last = stableRules;
  if (last && last.size === rules.size && [...rules].every(([app, c]) => last.get(app) === c)) {
    return last;
  }
  stableRules = rules;
  return rules;
}

/**
 * Everything the derived queries need for each day, with one query for all their events and
 * focus. Each day gets events from the evening before (`lookbackStart`, about 20:00, so a night
 * that began before midnight is seen whole) to 14 hours after it (the next morning, for "phone
 * off by bedtime"), app tags, focus, answers, the day's type and a Slip's reason. Focus is the sessions plus the
 * answered Unconfirmed windows (minus what sessions cover), so every number reads one list; the
 * mock adds its demo focus so EARNED/SLIP can be seen.
 */
export async function loadTrackingDays(
  db: SQLiteDatabase,
  source: TrackingSource,
  settings: Settings,
  days: Day[],
  now: number,
): Promise<DayInput[]> {
  if (days.length === 0) return [];
  const config = dayConfig(settings);
  const windows = days.map((day) => dayWindow(day, config));
  const starts = days.map((day) => lookbackStart(day, config, settings));
  const from = Math.min(...starts);
  const to = Math.min(Math.max(...windows.map((w) => w.end)) + 14 * HOUR, now + 1);
  const sorted = [...days].sort();
  const [events, rules, focus, answers, marks, browsers, overrides, reasons, blockerRow] =
    await Promise.all([
      loadEvents(db, source.device, from, to),
      getAppRules(db),
      listFocusSessions(db, from, to, now),
      loadConfirmations(db, sorted[0], sorted[sorted.length - 1]),
      loadDayMarks(db, sorted[0], sorted[sorted.length - 1]),
      getBrowserApps(db),
      loadJunkOverrides(db, sorted[0], sorted[sorted.length - 1]),
      loadJunkReasons(db, sorted[0], sorted[sorted.length - 1]),
      db.getFirstAsync<{ value: string }>("SELECT value FROM settings WHERE key = 'blocker'"),
    ]);
  const blockedSites = sameSites(parseState(blockerRow?.value ?? null, config.timeZone).sites);
  const inForce = decisionsInForce(answers);
  const tags = sameRules(rules);
  const browserSet = sameBrowsers(browsers);
  return days.map((day, i) => {
    const w = windows[i];
    const demo = isMockSource(source) ? source.focusFor(day, now) : [];
    const sessions = [...focus.filter((f) => f.end > w.start && f.start < w.end), ...demo];
    const confirmations = inForce.filter((c) => c.day === day);
    return {
      day,
      config,
      events: sameEvents(
        `${source.device}|${day}`,
        events.filter((e) => e.ts >= starts[i] && e.ts < w.end + 14 * HOUR),
      ),
      rules: tags,
      // Overlaps merged (a timer and a logged session over the same hour count once).
      focus: unionFocus([...sessions, ...confirmedFocus(confirmations, sessions)]),
      // A finished day's events end 14h after it, so its `now` stops there: the same input
      // on every reload (and the same cache hits), whatever the clock says.
      now: Math.min(now, w.end + 14 * HOUR),
      confirmations,
      dayType: dayTypeOf(marks, day),
      browsers: browserSet,
      junkGraceMin: settings.junkGraceMin,
      blockedSites,
      overrides: overrides.filter((o) => o.day === day).map(({ app, start }) => ({ app, start })),
      junkReasons: reasonsInForce(reasons, day, w.end),
    };
  });
}
