import type { SQLiteDatabase } from 'expo-sqlite';

import { DEFAULT_JUNK_APPS, KNOWN_BROWSERS } from '@/tracking/apps';
import type { AppClass, AppInfo, TrackingEvent, TrackingSource } from '@/tracking/types';

import { notifyDbChanged } from '../events';

/** Appends events; ones already stored (same device, kind, time and app) are skipped. */
export async function insertEvents(db: SQLiteDatabase, device: string, events: TrackingEvent[]) {
  if (events.length === 0) return 0;
  let added = 0;
  // A plain transaction on this connection: an exclusive one opens a second connection, which
  // can collide with other writers. INSERT OR IGNORE keeps it safe to interleave.
  await db.withTransactionAsync(async () => {
    const statement = await db.prepareAsync(
      'INSERT OR IGNORE INTO device_event (device, kind, app, url, ts) VALUES (?, ?, ?, ?, ?)',
    );
    try {
      for (const e of events) {
        const result = await statement.executeAsync(device, e.kind, e.app, e.site ?? null, e.ts);
        added += result.changes;
      }
    } finally {
      await statement.finalizeAsync();
    }
  });
  return added;
}

export async function loadEvents(
  db: SQLiteDatabase,
  device: string,
  from: number,
  to: number,
): Promise<TrackingEvent[]> {
  return db.getAllAsync<TrackingEvent>(
    'SELECT kind, ts, app, url AS site FROM device_event WHERE device = ? AND ts >= ? AND ts < ? ORDER BY ts',
    device,
    from,
    to,
  );
}

/** Apps tagged Junk out of the box (one statement). Existing tags are never overwritten. */
export async function ensureDefaultAppRules(db: SQLiteDatabase) {
  if (DEFAULT_JUNK_APPS.length === 0) return;
  await db.runAsync(
    `INSERT OR IGNORE INTO app_rule (app_or_domain, class, is_browser) VALUES ${DEFAULT_JUNK_APPS.map(() => "(?, 'junk', ?)").join(', ')}`,
    ...DEFAULT_JUNK_APPS.flatMap((app) => [app, KNOWN_BROWSERS.includes(app) ? 1 : 0]),
  );
}

export async function getAppRules(db: SQLiteDatabase): Promise<Map<string, AppClass>> {
  const rows = await db.getAllAsync<{ app_or_domain: string; class: AppClass }>(
    'SELECT app_or_domain, class FROM app_rule',
  );
  return new Map(rows.map((row) => [row.app_or_domain, row.class]));
}

/**
 * Tags an app. `notify: false` leaves telling the screens to the caller, so a run of quick
 * re-tags reloads Today (and its two weeks of history) once, not once per tap.
 */
/** Apps flagged as browsers (Junk only after the grace minutes). */
export async function getBrowserApps(db: SQLiteDatabase): Promise<Set<string>> {
  const rows = await db.getAllAsync<{ app_or_domain: string }>(
    'SELECT app_or_domain FROM app_rule WHERE is_browser = 1',
  );
  return new Set(rows.map((r) => r.app_or_domain));
}

export async function setAppRule(
  db: SQLiteDatabase,
  app: string,
  appClass: AppClass,
  { notify = true }: { notify?: boolean } = {},
) {
  // A known browser is flagged when it's first tagged; an existing flag is kept.
  await db.runAsync(
    `INSERT INTO app_rule (app_or_domain, class, is_browser) VALUES (?, ?, ?)
     ON CONFLICT (app_or_domain) DO UPDATE SET class = excluded.class`,
    app,
    appClass,
    KNOWN_BROWSERS.includes(app) ? 1 : 0,
  );
  if (notify) {
    notifyDbChanged('tracking');
    notifyDbChanged('history');
  }
}

/** Labels and icons are looked up again after this long (apps get renamed and re-iconed). */
const APP_INFO_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;

/**
 * Name and icon per package, from the cache, asking the source only for packages it doesn't
 * know yet. Apps without a launcher entry are left out.
 */
export async function getAppInfos(
  db: SQLiteDatabase,
  source: TrackingSource,
  packages: string[],
  now = Date.now(),
): Promise<Map<string, AppInfo>> {
  const cached = await db.getAllAsync<{
    package: string;
    name: string;
    icon: string | null;
    launchable: number;
    fetched_at: number;
  }>('SELECT * FROM app_info');
  const fresh = new Map(
    cached
      .filter((row) => now - row.fetched_at < APP_INFO_MAX_AGE_MS)
      .map((row) => [row.package, row]),
  );
  const missing = packages.filter((p) => !fresh.has(p));
  if (missing.length > 0) {
    const found = new Map((await source.getApps(missing)).map((a) => [a.packageName, a]));
    for (const pkg of missing) {
      const app = found.get(pkg);
      await db.runAsync(
        `INSERT INTO app_info (package, name, icon, launchable, fetched_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (package) DO UPDATE SET name = excluded.name, icon = excluded.icon,
           launchable = excluded.launchable, fetched_at = excluded.fetched_at`,
        pkg,
        app?.name ?? pkg,
        app?.icon ?? null,
        app ? 1 : 0,
        now,
      );
      fresh.set(pkg, {
        package: pkg,
        name: app?.name ?? pkg,
        icon: app?.icon ?? null,
        launchable: app ? 1 : 0,
        fetched_at: now,
      });
    }
  }
  const result = new Map<string, AppInfo>();
  for (const pkg of packages) {
    const row = fresh.get(pkg);
    if (row?.launchable) result.set(pkg, { packageName: pkg, name: row.name, icon: row.icon });
  }
  return result;
}

/**
 * Every cached label, without icons (those are big): names of launchable apps, and which
 * packages are cached and fresh, so only the rest need asking the phone.
 */
export async function getCachedAppNames(db: SQLiteDatabase, now = Date.now()) {
  const rows = await db.getAllAsync<{
    package: string;
    name: string;
    launchable: number;
    fetched_at: number;
  }>('SELECT package, name, launchable, fetched_at FROM app_info');
  const names = new Map<string, string>();
  const known = new Set<string>();
  for (const row of rows) {
    if (now - row.fetched_at < APP_INFO_MAX_AGE_MS) known.add(row.package);
    if (row.launchable) names.set(row.package, row.name);
  }
  return { names, known };
}

/** The last utility event per kind ('call', 'hotspot'), to tell a change from a repeat. */
export async function lastUtilityEvents(db: SQLiteDatabase, device: string) {
  const rows = await db.getAllAsync<{ app: string; kind: TrackingEvent['kind'] }>(
    `SELECT app, kind FROM device_event e
     WHERE device = ? AND kind IN ('utility_start', 'utility_end') AND ts = (
       SELECT MAX(ts) FROM device_event
       WHERE device = e.device AND app = e.app AND kind IN ('utility_start', 'utility_end')
     )`,
    device,
  );
  return new Map(rows.map((row) => [row.app, row.kind]));
}
