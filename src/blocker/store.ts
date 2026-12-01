// The blocker's state lives on the phone with the service (SharedPreferences, read by
// BlockerService), not in SQLite: it has to work while the app is closed. Where the native
// module isn't built in (iOS, Expo Go) an in-memory copy stands in so the screen still works.
import { type NativeApp, UsageTracker } from '../../modules/usage-tracker';

import { type BlockerState, parseState } from './model';

export type BlockerSnapshot = {
  state: BlockerState;
  /** The service has run at least once: loosening now waits a day. */
  armed: boolean;
  /** Switched on in Accessibility settings. */
  enabled: boolean;
  /** The app may switch it on itself (WRITE_SECURE_SETTINGS granted over adb). */
  canSwitch: boolean;
  /** Blocks, newest last. */
  hits: { at: number; site: string }[];
  /** False on iOS / Expo Go, where nothing is enforced. */
  native: boolean;
};

let memory: string | null = null;

export function readBlocker(tz: string): BlockerSnapshot {
  if (!UsageTracker) {
    return {
      state: parseState(memory, tz),
      armed: false,
      enabled: false,
      canSwitch: false,
      hits: [],
      native: false,
    };
  }
  const raw = UsageTracker.getBlocker();
  let hits: BlockerSnapshot['hits'] = [];
  try {
    hits = (JSON.parse(raw.hits) as [number, string][]).map(([at, site]) => ({ at, site }));
  } catch {
    hits = [];
  }
  return {
    state: parseState(raw.state, tz),
    armed: raw.armedAt > 0,
    enabled: raw.enabled,
    canSwitch: raw.canSwitch,
    hits,
    native: true,
  };
}

/** Apps the picker offers; empty where the native module isn't built in. */
export async function listApps(): Promise<{ packageName: string; label: string }[]> {
  return UsageTracker ? UsageTracker.listApps() : [];
}

/** Label and icon for each blocked app that's installed. */
export async function appInfos(packages: string[]): Promise<Map<string, NativeApp>> {
  if (!UsageTracker || packages.length === 0) return new Map();
  const apps = await UsageTracker.getApps(packages);
  return new Map(apps.map((a) => [a.packageName, a]));
}

export function writeBlocker(state: BlockerState) {
  const json = JSON.stringify(state);
  if (UsageTracker) UsageTracker.setBlockerState(json);
  else memory = json;
}

/** Switches the blocker on directly; false when the app isn't allowed to (open settings then). */
export function turnOnBlocker(): boolean {
  return UsageTracker?.turnOnBlocker() ?? false;
}

export function openBlockerSettings() {
  UsageTracker?.openBlockerSettings();
}
