// Where the blocker's lists and window live. Two copies, kept equal:
// - the synced one: `settings` row 'blocker' (JSON), so the Mac gets the phone's edits and the
//   other way round;
// - on the phone, the service's own (SharedPreferences, read by BlockerService), since it must
//   work while the app is closed.
// Each copy carries updatedAt; reading picks the newer and copies it over the older one.
import type { SQLiteDatabase } from 'expo-sqlite';
import { Platform } from 'react-native';

import { type NativeApp, UsageTracker } from '../../modules/usage-tracker';
import { type BlockerState, defaultState, newest, parseState } from './model';

const KEY = 'blocker';

export type BlockerSnapshot = {
  state: BlockerState;
  /** A blocker has run (here or on the other device): loosening now waits a day. */
  armed: boolean;
  /** The blocker's VPN is allowed and running (phone); the Mac app always blocks. */
  enabled: boolean;
  /** The app can start it (Android asks to allow the VPN the first time). */
  canSwitch: boolean;
  /** When the VPN was last switched off from outside (0: never; phone). */
  revokedAt: number;
  /** Private DNS on (Automatic or a provider): it goes around the blocker (phone). */
  privateDnsOn: boolean;
  /** The blocker may open the block page (phone: "Display over other apps"). */
  canOpenPages: boolean;
  /** Blocks on this device, newest last. */
  hits: { at: number; site: string }[];
  /** False on the Mac (web) and iOS: nothing native here; the Mac's own blocker is separate. */
  native: boolean;
};

/** The synced copy, and its text as saved (an older save may still hold plain private names). */
async function readSynced(
  db: SQLiteDatabase,
  tz: string,
): Promise<{ state: BlockerState; text: string } | null> {
  const row = await db.getFirstAsync<{ value: string }>(
    'SELECT value FROM settings WHERE key = ?',
    KEY,
  );
  return row ? { state: parseState(row.value, tz), text: row.value } : null;
}

async function writeSynced(db: SQLiteDatabase, state: BlockerState) {
  await db.runAsync(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    KEY,
    JSON.stringify(state),
  );
}

/**
 * The blocker as it stands, both copies made equal: the newer one wins (an edit on the Mac
 * reaches the phone's service; the phone's own reaches the Mac on the next sync).
 */
export async function readBlocker(db: SQLiteDatabase, tz: string): Promise<BlockerSnapshot> {
  const saved = await readSynced(db, tz);
  const synced = saved?.state ?? null;
  if (!UsageTracker) {
    const state = synced ?? defaultState(tz);
    // Re-saved as read: private sites from an older save become fingerprints on disk too.
    if (saved && saved.text !== JSON.stringify(state)) await writeSynced(db, state);
    const hits = Platform.OS === 'web' ? await macHits() : [];
    return {
      state,
      armed: state.armedAt > 0,
      // The Mac app blocks while it runs (its menu-bar half watches every app and browser).
      enabled: Platform.OS === 'web',
      canSwitch: false,
      revokedAt: 0,
      privateDnsOn: false,
      canOpenPages: true,
      hits,
      native: false,
    };
  }
  const raw = UsageTracker.getBlocker();
  const local = raw.state ? parseState(raw.state, tz) : null;
  let state = newest(local, synced) ?? defaultState(tz);
  // The service ran first: the synced copy learns it, so the Mac holds the 24-hour rule too.
  if (raw.armedAt > 0 && !state.armedAt) state = { ...state, armedAt: raw.armedAt };
  const json = JSON.stringify(state);
  if (raw.state !== json) UsageTracker.setBlockerState(json);
  // Compared with the text as saved, so an older save's plain private names are rewritten.
  if (!saved || saved.text !== json) await writeSynced(db, state);
  let hits: BlockerSnapshot['hits'] = [];
  try {
    hits = (JSON.parse(raw.hits) as [number, string][]).map(([at, site]) => ({ at, site }));
  } catch {
    hits = [];
  }
  return {
    state,
    armed: raw.armedAt > 0 || state.armedAt > 0,
    enabled: raw.enabled,
    canSwitch: raw.canSwitch,
    revokedAt: raw.revokedAt ?? 0,
    // Automatic or a provider: the phone tries encrypted DNS first and the blocker sees nothing.
    privateDnsOn: raw.privateDns === 'hostname' || raw.privateDns === 'opportunistic',
    canOpenPages: raw.canOpenPages ?? true,
    hits,
    native: true,
  };
}

/** Saves an edit to both copies, stamped now. */
export async function writeBlocker(db: SQLiteDatabase, state: BlockerState): Promise<void> {
  const next = { ...state, updatedAt: Date.now() };
  if (UsageTracker) UsageTracker.setBlockerState(JSON.stringify(next));
  await writeSynced(db, next);
}

/** The Mac's blocks today and before, from its server. */
async function macHits(): Promise<BlockerSnapshot['hits']> {
  try {
    return (await (await fetch('/api/blocker/hits')).json()) as BlockerSnapshot['hits'];
  } catch {
    return [];
  }
}

/** Apps the picker offers: the phone's launcher apps, or the Mac's /Applications. */
export async function listApps(): Promise<{ packageName: string; label: string }[]> {
  if (UsageTracker) return UsageTracker.listApps();
  if (Platform.OS !== 'web') return [];
  try {
    return (await (await fetch('/api/apps')).json()) as { packageName: string; label: string }[];
  } catch {
    return [];
  }
}

/** Label and icon for each blocked app that's on this device. */
export async function appInfos(
  packages: string[],
  db?: SQLiteDatabase,
): Promise<Map<string, NativeApp>> {
  if (packages.length === 0) return new Map();
  if (UsageTracker) {
    const apps = await UsageTracker.getApps(packages);
    return new Map(apps.map((a) => [a.packageName, a]));
  }
  // The Mac: its own apps by bundle id, and the phone's by the labels and icons it synced.
  const found = new Map<string, NativeApp>();
  if (db) {
    const marks = packages.map(() => '?').join(', ');
    const rows = await db.getAllAsync<{ package: string; name: string; icon: string | null }>(
      `SELECT package, name, icon FROM app_info WHERE package IN (${marks})`,
      ...packages,
    );
    for (const r of rows) {
      found.set(r.package, { packageName: r.package, label: r.name, icon: r.icon });
    }
  }
  for (const a of await listApps()) {
    if (packages.includes(a.packageName) && !found.has(a.packageName)) {
      found.set(a.packageName, { packageName: a.packageName, label: a.label, icon: null });
    }
  }
  return found;
}

/** Switches the blocker on directly; false when the app isn't allowed to (open settings then). */
export function turnOnBlocker(): boolean {
  return UsageTracker?.turnOnBlocker() ?? false;
}

export function openBlockerSettings() {
  UsageTracker?.openBlockerSettings();
}

/** Settings for "Display over other apps", which lets the blocker open the block page. */
export function allowOpeningPages() {
  UsageTracker?.allowOpeningPages();
}
