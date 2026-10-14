import type { SQLiteDatabase } from 'expo-sqlite';

import { DEFAULT_JUNK_APPS } from '@/tracking/apps';
import type { AppClass, TrackingEvent } from '@/tracking/types';

import { notifyDbChanged } from '../events';

/** Appends events; ones already stored (same device, kind, time and app) are skipped. */
export async function insertEvents(db: SQLiteDatabase, device: string, events: TrackingEvent[]) {
  if (events.length === 0) return 0;
  let added = 0;
  await db.withExclusiveTransactionAsync(async (tx) => {
    const statement = await tx.prepareAsync(
      'INSERT OR IGNORE INTO device_event (device, kind, app, ts) VALUES (?, ?, ?, ?)',
    );
    try {
      for (const e of events) {
        const result = await statement.executeAsync(device, e.kind, e.app, e.ts);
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
    'SELECT kind, ts, app FROM device_event WHERE device = ? AND ts >= ? AND ts < ? ORDER BY ts',
    device,
    from,
    to,
  );
}

/** Apps tagged Junk out of the box. Existing tags are never overwritten. */
export async function ensureDefaultAppRules(db: SQLiteDatabase) {
  for (const app of DEFAULT_JUNK_APPS) {
    await db.runAsync(
      "INSERT OR IGNORE INTO app_rule (app_or_domain, class) VALUES (?, 'junk')",
      app,
    );
  }
}

export async function getAppRules(db: SQLiteDatabase): Promise<Map<string, AppClass>> {
  const rows = await db.getAllAsync<{ app_or_domain: string; class: AppClass }>(
    'SELECT app_or_domain, class FROM app_rule',
  );
  return new Map(rows.map((row) => [row.app_or_domain, row.class]));
}

export async function setAppRule(db: SQLiteDatabase, app: string, appClass: AppClass) {
  await db.runAsync(
    `INSERT INTO app_rule (app_or_domain, class) VALUES (?, ?)
     ON CONFLICT (app_or_domain) DO UPDATE SET class = excluded.class`,
    app,
    appClass,
  );
  notifyDbChanged();
}
