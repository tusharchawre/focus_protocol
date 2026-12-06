// Rows as PageOS sends them, for the reading tests (reading.test.ts, engine.test.ts).
import { testDb } from '../db/testing/test-db';

export const HASH = 'a'.repeat(64);
// 2026-12-03 02:00 in Kolkata: before the 4 AM boundary, so it counts for 12-02.
export const LATE_NIGHT = Date.UTC(2026, 11, 2, 20, 30);

export const book = (updatedAt: number, extra: object = {}) => ({
  fileHash: HASH,
  title: 'Walden',
  author: 'Thoreau',
  addedAt: 1,
  progress: 0.25,
  lastLocator: '{"href":"c1.xhtml","progression":0.5}',
  status: 'READING',
  updatedAt,
  ...extra,
});

export const session = (uid: string, positionsRead: number) => ({
  uid,
  fileHash: HASH,
  startedAt: LATE_NIGHT - 600_000,
  endedAt: LATE_NIGHT,
  pagesTurned: positionsRead,
  positionsRead,
  updatedAt: LATE_NIGHT,
});

export async function phoneWithHabit() {
  const { db } = await testDb();
  await db.runAsync(
    "INSERT INTO habit (name, type, category, schedule_kind, quota, created_at) VALUES ('Read', 'count', 'growth', 'days', 20, 1)",
  );
  await db.runAsync(
    `INSERT OR REPLACE INTO settings (key, value) VALUES ('pageosHabitId', '1'), ('timeZone', '"Asia/Kolkata"')`,
  );
  return db;
}
