import { Database } from 'bun:sqlite';
import { expect, test } from 'bun:test';
import type { SQLiteDatabase } from 'expo-sqlite';

import { migrations } from '@/db/schema';
import { defaultSettings } from '@/settings/model';

import { syncTracking } from './sync';
import type { TrackingEvent, TrackingSource, UtilityState } from './types';

/** expo-sqlite's async API over an in-memory bun:sqlite database. */
async function testDb() {
  const raw = new Database(':memory:');
  for (const m of migrations) {
    if (typeof m === 'string') raw.exec(m);
    else
      await m({
        execAsync: async (sql: string) => void raw.exec(sql),
        getAllAsync: async (sql: string) => raw.query(sql).all(),
      } as never);
  }
  const run = (sql: string, ...params: unknown[]) => {
    const r = raw.query(sql).run(...(params as never[]));
    return { lastInsertRowId: Number(r.lastInsertRowid), changes: r.changes };
  };
  const db = {
    runAsync: async (sql: string, ...params: unknown[]) => run(sql, ...params),
    getFirstAsync: async (sql: string, ...params: unknown[]) =>
      raw.query(sql).get(...(params as never[])),
    getAllAsync: async (sql: string, ...params: unknown[]) =>
      raw.query(sql).all(...(params as never[])),
    prepareAsync: async (sql: string) => ({
      executeAsync: async (...params: unknown[]) => run(sql, ...params),
      finalizeAsync: async () => {},
    }),
    withExclusiveTransactionAsync: async (task: (tx: unknown) => Promise<void>) => task(db),
  } as unknown as SQLiteDatabase;
  return { db, raw };
}

class FakeSource implements TrackingSource {
  readonly device = 'phone';
  readonly available = true;
  utility: UtilityState = { call: false, hotspot: false };
  constructor(private readonly events: TrackingEvent[]) {}
  async hasPermission() {
    return true;
  }
  async requestPermission() {}
  async queryEvents(from: number, to: number) {
    return this.events.filter((e) => e.ts >= from && e.ts < to);
  }
  async getApps() {
    return [];
  }
  async getUtilityState() {
    return this.utility;
  }
}

const NOW = Date.parse('2026-10-14T15:00:00Z');
const settings = { ...defaultSettings(), timeZone: 'UTC' };

test('re-syncing the same events stores each once', async () => {
  const { db, raw } = await testDb();
  const events: TrackingEvent[] = [
    { kind: 'startup', ts: NOW - 3 * 3600_000, app: null },
    { kind: 'app_fg', ts: NOW - 2 * 3600_000, app: 'com.google.android.youtube' },
    { kind: 'app_bg', ts: NOW - 2 * 3600_000 + 600_000, app: 'com.google.android.youtube' },
    { kind: 'screen_off', ts: NOW - 3600_000, app: null },
  ];
  const source = new FakeSource([...events, ...events]);
  await syncTracking(db, source, settings, NOW);
  await syncTracking(db, source, settings, NOW + 60_000);
  const count = raw
    .query("SELECT COUNT(*) AS n FROM device_event WHERE kind != 'utility_end'")
    .get() as { n: number };
  expect(count.n).toBe(4);
});

test('hotspot on then off becomes a utility window', async () => {
  const { db, raw } = await testDb();
  const source = new FakeSource([]);
  source.utility = { call: false, hotspot: true };
  await syncTracking(db, source, settings, NOW);
  await syncTracking(db, source, settings, NOW + 60_000); // still on: no new event
  source.utility = { call: false, hotspot: false };
  await syncTracking(db, source, settings, NOW + 120_000);
  const rows = raw
    .query("SELECT kind, ts FROM device_event WHERE app = 'hotspot' ORDER BY ts")
    .all();
  expect(rows).toEqual([
    { kind: 'utility_start', ts: NOW },
    { kind: 'utility_end', ts: NOW + 120_000 },
  ]);
});

test('without permission nothing is stored', async () => {
  const { db, raw } = await testDb();
  const source = new FakeSource([{ kind: 'startup', ts: NOW - 1000, app: null }]);
  source.hasPermission = async () => false;
  expect(await syncTracking(db, source, settings, NOW)).toBe(false);
  expect((raw.query('SELECT COUNT(*) AS n FROM device_event').get() as { n: number }).n).toBe(0);
});
