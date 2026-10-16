// What the native First-Junk watcher is told: the rules (config) and what's known about today.
// Pure, so it can be tested; watcher.ts sends it across the bridge.

import type { Settings } from '@/settings/model';

import { DEFAULT_JUNK_APPS } from './apps';
import { type DayInput, dayWindow, firstChill, wakeFor } from './derive';
import type { FocusSpan } from './slip-rule';
import type { AppClass } from './types';

/** The rules, as WatcherStore.kt reads them. */
export type WatcherConfig = {
  enabled: boolean;
  pollSec: number;
  graceMin: number;
  junkApps: string[];
  browsers: string[];
  boundaryHour: number;
  timeZone: string;
  wakeTarget: string;
  freeBlock: { start: string; end: string };
  focusMinutesBeforeChill: number;
  earnedAfterWakeMin: number;
  /** For working out waking natively when JS hasn't run since the boundary (WakeRule.kt). */
  overnightMinMinutes: number;
  glanceMaxMinutes: number;
  sleepWindow: { start: string; end: string };
};

/** What's known about today, as WatcherStore.kt reads it. */
export type WatcherDay = {
  day: string;
  /** Waking (the wake target on a sleepless day); null while the night isn't over. */
  wakeAt: number | null;
  focus: FocusSpan[];
  dayType: 'normal' | 'sick' | 'leave' | 'rest';
  /** First Junk already decided (Earned or Slip): the watcher idles. */
  decided: boolean;
};

/** Apps that count as Junk: tagged Junk, plus the defaults nobody has re-tagged. */
export function junkApps(rules: Map<string, AppClass>): string[] {
  const tagged = [...rules].filter(([, c]) => c === 'junk').map(([app]) => app);
  return [...tagged, ...DEFAULT_JUNK_APPS.filter((app) => !rules.has(app))].sort();
}

export function watcherConfig(
  settings: Settings,
  rules: Map<string, AppClass>,
  browsers: ReadonlySet<string>,
): WatcherConfig {
  return {
    enabled: settings.phoneOnCheckEnabled,
    pollSec: settings.firstJunkPollSec,
    graceMin: settings.junkGraceMin,
    junkApps: junkApps(rules),
    browsers: [...browsers].sort(),
    boundaryHour: settings.dayBoundaryHour,
    timeZone: settings.timeZone,
    wakeTarget: settings.wakeTarget,
    freeBlock: settings.freeBlock,
    focusMinutesBeforeChill: settings.focusMinutesBeforeChill,
    earnedAfterWakeMin: settings.earnedAfterWakeMin,
    overnightMinMinutes: settings.overnightMinMinutes,
    glanceMaxMinutes: settings.glanceMaxMinutes,
    sleepWindow: settings.sleepWindow,
  };
}

export function watcherDay(input: DayInput, settings: Settings): WatcherDay {
  const wake = wakeFor(input, settings);
  const chill = firstChill(input, settings);
  const window = dayWindow(input.day, input.config);
  return {
    day: input.day,
    wakeAt: wake.status === 'pending' ? null : wake.at,
    focus: input.focus
      .filter((f) => f.end > window.start && f.start < window.end)
      .map((f) => ({ end: f.end, minutes: f.minutes })),
    dayType: input.dayType ?? 'normal',
    decided: chill.status === 'earned' || chill.status === 'slip',
  };
}
