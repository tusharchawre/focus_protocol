// The bridge to the native First-Junk watcher (modules/usage-tracker). JS knows the rules and
// today's state (waking, focus, day type); the watcher on the phone uses them to judge the
// first Junk the moment it happens, even with the app closed. No-op without the native module
// (Expo Go, iOS, the mock).

import type { SQLiteDatabase } from 'expo-sqlite';

import { markNotJunk } from '@/db/repos/junk';
import type { Settings } from '@/settings/model';
import { dayOf } from '@/time';
import { dayConfig } from '@/settings/model';

import { UsageTracker } from '../../modules/usage-tracker';
import type { WatcherConfig, WatcherDay } from './watcher-state';

export { watcherConfig, watcherDay } from './watcher-state';

// Only changes cross the bridge.
let sentConfig = '';
let sentDay = '';

/** Hands the watcher the rules and today's state (only what changed). */
export function pushWatcher(config: WatcherConfig, day: WatcherDay) {
  if (!UsageTracker) return;
  const dayJson = JSON.stringify(day);
  if (dayJson !== sentDay) {
    UsageTracker.pushWatcherDay(dayJson);
    sentDay = dayJson;
  }
  const configJson = JSON.stringify(config);
  if (configJson !== sentConfig) {
    UsageTracker.configureWatcher(configJson);
    sentConfig = configJson;
  }
}

/** Once a launch: the nudge needs notification permission (Android 13+). */
let askedForNotifications = false;
export function askForNotificationsOnce() {
  if (!UsageTracker || askedForNotifications) return;
  askedForNotifications = true;
  if (!UsageTracker.hasNotificationPermission()) UsageTracker.requestNotificationPermission();
}

/**
 * Saves "Not Junk" taps made on nudges while the app wasn't running. Returns how many. Each is
 * acknowledged only after it's saved, so a failure halfway loses nothing (a tap saved twice is
 * harmless); one run at a time, so two callers can't acknowledge the same taps twice.
 */
export function saveNudgeNotJunk(db: SQLiteDatabase): Promise<number> {
  savingNotJunk ??= drainNotJunk(db).finally(() => {
    savingNotJunk = null;
  });
  return savingNotJunk;
}

let savingNotJunk: Promise<number> | null = null;

async function drainNotJunk(db: SQLiteDatabase): Promise<number> {
  if (!UsageTracker) return 0;
  let items: { day: string; app: string; sessionStart: number }[] = [];
  try {
    items = JSON.parse(UsageTracker.peekPendingNotJunk());
  } catch {
    return 0;
  }
  let saved = 0;
  try {
    for (const item of items) {
      await markNotJunk(db, { day: item.day, app: item.app, sessionStart: item.sessionStart });
      saved++;
    }
  } finally {
    if (saved > 0) UsageTracker.ackPendingNotJunk(saved);
  }
  return saved;
}

/** Today's logical day for the watcher (the background task has no screen state to ask). */
export function todayFor(settings: Settings, now = Date.now()) {
  return dayOf(now, dayConfig(settings));
}
