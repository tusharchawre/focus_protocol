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
    withTransactionAsync: async (task: () => Promise<void>) => task(),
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

test('auto-checks never backfill days before the habit existed', async () => {
  const { db, raw } = await testDb();
  // Created this afternoon (the 14th), auto-checked from First Junk.
  raw.exec(
    `INSERT INTO habit (name, type, category, schedule_kind, schedule_days, auto_check, created_at)
     VALUES ('No Junk until work is done', 'avoid', 'growth', 'days', 127, 'no_junk_until_work', ${NOW - 3600_000})`,
  );
  const at = (iso: string) => Date.parse(iso);
  const youtube = 'com.google.android.youtube';
  // Junk right after waking on the 12th and 13th (would be slips). Today: up at 11:00, Junk at
  // 14:00 with no focus logged, 3h after waking (earned: the limit is +2h).
  const events: TrackingEvent[] = ['2026-10-12', '2026-10-13'].flatMap((day) => [
    { kind: 'app_fg' as const, ts: at(`${day}T10:00:00Z`), app: youtube },
    { kind: 'app_bg' as const, ts: at(`${day}T10:30:00Z`), app: youtube },
  ]);
  events.push({ kind: 'app_fg', ts: at('2026-10-14T11:00:00Z'), app: 'com.whatsapp' });
  events.push({ kind: 'app_bg', ts: at('2026-10-14T11:10:00Z'), app: 'com.whatsapp' });
  events.push({ kind: 'app_fg', ts: at('2026-10-14T14:00:00Z'), app: youtube });
  events.push({ kind: 'app_bg', ts: at('2026-10-14T14:20:00Z'), app: youtube });

  await syncTracking(db, new FakeSource(events), settings, NOW);
  const logs = raw
    .query("SELECT day, value FROM habit_log WHERE source = 'auto' ORDER BY day")
    .all();
  expect(logs).toEqual([{ day: '2026-10-14', value: 1 }]);
});

test('a stale last-sync time from the caller (e.g. before a restore) is ignored', async () => {
  const { db, raw } = await testDb();
  const old: TrackingEvent = { kind: 'startup', ts: NOW - 3 * 24 * 3600_000, app: null };
  // The caller still thinks it synced a minute ago; the database (just restored) has no record.
  const stale = { ...settings, trackingLastSync: { phone: NOW - 60_000 } };
  await syncTracking(db, new FakeSource([old]), stale, NOW);
  const n = (
    raw.query("SELECT COUNT(*) AS n FROM device_event WHERE kind = 'startup'").get() as {
      n: number;
    }
  ).n;
  expect(n).toBe(1);
});

test('auto-checks load only days still unmarked', async () => {
  const { db, raw } = await testDb();
  raw.exec(
    `INSERT INTO habit (id, name, type, category, schedule_kind, auto_check, created_at)
     VALUES (1, 'No Junk until work is done', 'avoid', 'maintenance', 'days', 'no_junk_until_work',
       ${Date.parse('2026-10-01T12:00:00Z')})`,
  );
  // 7–13 Oct already marked; only 14 Oct (today) is open.
  for (let d = 7; d <= 13; d++) {
    raw.exec(
      `INSERT INTO habit_log (habit_id, day, value, source, ts) VALUES (1, '2026-10-${String(d).padStart(2, '0')}', 1, 'tap', 0)`,
    );
  }
  const reads: number[] = [];
  const getAll = db.getAllAsync.bind(db);
  (db as { getAllAsync: unknown }).getAllAsync = async (sql: string, ...params: unknown[]) => {
    if (sql.includes('FROM device_event WHERE device = ? AND ts >= ?'))
      reads.push(params[1] as number);
    return getAll(sql, ...(params as never[]));
  };
  await syncTracking(db, new FakeSource([]), settings, NOW);
  expect(reads).toHaveLength(1);
  // From the evening before 14 Oct, not a week back.
  expect(reads[0]).toBeGreaterThanOrEqual(Date.parse('2026-10-13T12:00:00Z'));
});

test('a manual mark landing mid-sync from another connection always wins', async () => {
  const { db, raw } = await testDb();
  raw.exec(
    `INSERT INTO habit (id, name, type, category, schedule_kind, auto_check, created_at)
     VALUES (1, 'No Junk until work is done', 'avoid', 'growth', 'days', 'no_junk_until_work',
       ${Date.parse('2026-10-01T12:00:00Z')})`,
  );
  // A Slip is decided once its day is over, so the race is on yesterday (13 Oct), answered BORED.
  raw.exec(
    `INSERT INTO first_junk_reason (day, reason, junk_at, app, created_at)
     VALUES ('2026-10-13', 'bored', ${Date.parse('2026-10-13T11:00:00Z')}, 'com.google.android.youtube',
       ${Date.parse('2026-10-13T12:00:00Z')})`,
  );
  for (let d = 7; d <= 12; d++) {
    raw.exec(
      `INSERT INTO habit_log (habit_id, day, value, source, ts) VALUES (1, '2026-10-${String(d).padStart(2, '0')}', 1, 'tap', 0)`,
    );
  }
  // The app (another connection, outside this runtime's queue) marks the day kept by hand at the
  // worst moment: right after the sync checked the day was untouched, or right before it writes.
  let marked = false;
  const markByHand = () => {
    if (marked) return;
    marked = true;
    raw.exec(
      `INSERT INTO habit_log (habit_id, day, value, source, ts) VALUES (1, '2026-10-13', 1, 'tap', 1)`,
    );
  };
  const getFirst = db.getFirstAsync.bind(db);
  (db as { getFirstAsync: unknown }).getFirstAsync = async (sql: string, ...params: unknown[]) => {
    const row = await getFirst(sql, ...(params as never[]));
    if (sql.includes('FROM habit_log')) markByHand();
    return row;
  };
  const run = db.runAsync.bind(db);
  (db as { runAsync: unknown }).runAsync = async (sql: string, ...params: unknown[]) => {
    if (sql.includes('INSERT INTO habit_log')) markByHand();
    return run(sql, ...(params as never[]));
  };
  const youtube = 'com.google.android.youtube';
  const events: TrackingEvent[] = [
    { kind: 'app_fg', ts: Date.parse('2026-10-13T11:00:00Z'), app: youtube },
    { kind: 'app_bg', ts: Date.parse('2026-10-13T11:30:00Z'), app: youtube },
  ];
  await syncTracking(db, new FakeSource(events), settings, NOW);
  expect(raw.query("SELECT value, source FROM habit_log WHERE day = '2026-10-13'").all()).toEqual([
    { value: 1, source: 'tap' },
  ]);
});

test('a would-be Slip is marked at the day rollover: WORK kept, GROGGY missed, Unknown left', async () => {
  const { db, raw } = await testDb();
  raw.exec(
    `INSERT INTO habit (id, name, type, category, schedule_kind, auto_check, created_at)
     VALUES (1, 'No Junk until work is done', 'avoid', 'growth', 'days', 'no_junk_until_work',
       ${Date.parse('2026-10-01T12:00:00Z')})`,
  );
  for (let d = 7; d <= 10; d++) {
    raw.exec(
      `INSERT INTO habit_log (habit_id, day, value, source, ts) VALUES (1, '2026-10-${String(d).padStart(2, '0')}', 1, 'tap', 0)`,
    );
  }
  // YouTube at 11:00 each day, no focus, no night before: a would-be Slip on 11–14 Oct.
  const youtube = 'com.google.android.youtube';
  const events: TrackingEvent[] = ['11', '12', '13', '14'].flatMap((d) => [
    { kind: 'app_fg', ts: Date.parse(`2026-10-${d}T11:00:00Z`), app: youtube },
    { kind: 'app_bg', ts: Date.parse(`2026-10-${d}T11:30:00Z`), app: youtube },
  ]);
  // 11 Oct never answered (Unknown); 12 GROGGY; 13 DID WORK FIRST; today BORED (still editable).
  const reason = (day: string, r: string) =>
    `('${day}', '${r}', ${Date.parse(`${day}T11:00:00Z`)}, '${youtube}', ${Date.parse(`${day}T12:00:00Z`)})`;
  raw.exec(
    `INSERT INTO first_junk_reason (day, reason, junk_at, app, created_at) VALUES
       ${reason('2026-10-12', 'groggy')}, ${reason('2026-10-13', 'work')}, ${reason('2026-10-14', 'bored')}`,
  );
  await syncTracking(db, new FakeSource(events), settings, NOW);
  expect(
    raw.query("SELECT day, value FROM habit_log WHERE day >= '2026-10-11' ORDER BY day").all(),
  ).toEqual([
    { day: '2026-10-12', value: -1 },
    { day: '2026-10-13', value: 1 },
  ]);
});
