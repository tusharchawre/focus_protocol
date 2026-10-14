import { Database } from 'bun:sqlite';
import { describe, expect, test } from 'bun:test';
import type { SQLiteDatabase } from 'expo-sqlite';

import { migrations } from '../schema';
import { setAvoidOutcome, setDayTotal, toggleCheckHabit } from './logs';
import { endSession, getOpenSession, startSession } from './sessions';
import { createTag, listTags } from './tags';

/** expo-sqlite's async API over bun:sqlite. Every call yields first, so calls interleave. */
async function testDb() {
  const raw = new Database(':memory:');
  for (const migration of migrations) {
    if (typeof migration === 'string') raw.exec(migration);
    else
      await migration({
        execAsync: async (sql: string) => void raw.exec(sql),
        getAllAsync: async (sql: string) => raw.query(sql).all(),
      } as never);
  }
  raw.exec(
    `INSERT INTO habit (id, name, type, category, schedule_kind, created_at)
     VALUES (1, 'Water', 'check', 'maintenance', 'days', 0)`,
  );
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
  const db: SQLiteDatabase = {
    async runAsync(sql: string, ...params: unknown[]) {
      await tick();
      const result = raw.query(sql).run(...(params as never[]));
      return { lastInsertRowId: Number(result.lastInsertRowid), changes: result.changes };
    },
    async getFirstAsync(sql: string, ...params: unknown[]) {
      await tick();
      return raw.query(sql).get(...(params as never[]));
    },
    async getAllAsync(sql: string, ...params: unknown[]) {
      await tick();
      return raw.query(sql).all(...(params as never[]));
    },
    async withExclusiveTransactionAsync(task: (tx: unknown) => Promise<void>) {
      raw.exec('BEGIN');
      try {
        await task(db);
        raw.exec('COMMIT');
      } catch (error) {
        raw.exec('ROLLBACK');
        throw error;
      }
    },
  } as unknown as SQLiteDatabase;
  const total = () =>
    (raw.query('SELECT COALESCE(SUM(value), 0) AS t FROM habit_log').get() as { t: number }).t;
  return { db, raw, total };
}

const DAY = '2026-10-14';

describe('double taps write once', () => {
  test('checking twice from the same unchecked screen checks once', async () => {
    const { db, total } = await testDb();
    await Promise.all([toggleCheckHabit(db, 1, DAY, false), toggleCheckHabit(db, 1, DAY, false)]);
    expect(total()).toBe(1);
  });

  test('one uncheck clears the day even after a double check', async () => {
    const { db, raw, total } = await testDb();
    raw.exec(
      `INSERT INTO habit_log (habit_id, day, value, source, ts) VALUES (1, '${DAY}', 1, 'tap', 1)`,
    );
    raw.exec(
      `INSERT INTO habit_log (habit_id, day, value, source, ts) VALUES (1, '${DAY}', 1, 'tap', 2)`,
    );
    await toggleCheckHabit(db, 1, DAY, true);
    expect(total()).toBe(0);
  });

  test('marking a protocol twice at once leaves one mark', async () => {
    const { db, total } = await testDb();
    await Promise.all([setAvoidOutcome(db, 1, DAY, 'kept'), setAvoidOutcome(db, 1, DAY, 'kept')]);
    expect(total()).toBe(1);
  });

  test('the same tag added twice (any case) exists once', async () => {
    const { db } = await testDb();
    const [a, b] = await Promise.all([createTag(db, 1, 'Theory'), createTag(db, 1, ' theory ')]);
    expect(a).toBe(b);
    expect(await listTags(db, 1)).toHaveLength(1);
  });

  test('starting twice opens one session', async () => {
    const { db, raw } = await testDb();
    const [a, b] = await Promise.all([startSession(db, 1), startSession(db, 1)]);
    expect(a).toBe(b);
    expect((raw.query('SELECT COUNT(*) AS n FROM session').get() as { n: number }).n).toBe(1);
  });

  test('ending a session twice logs its minutes once', async () => {
    const { db, total } = await testDb();
    await startSession(db, 1, 0);
    const session = (await getOpenSession(db))!;
    const end = { energy: null, note: '', now: 30 * 60_000 };
    await endSession(db, session, DAY, end);
    await endSession(db, session, DAY, end);
    expect(total()).toBe(30);
  });

  test('set total lands on the typed total, whatever the count was', async () => {
    const { db, raw, total } = await testDb();
    raw.exec(
      `INSERT INTO habit_log (habit_id, day, value, source, ts) VALUES (1, '${DAY}', 7, 'tap', 1)`,
    );
    await Promise.all([setDayTotal(db, 1, DAY, 3), setDayTotal(db, 1, DAY, 3)]);
    expect(total()).toBe(3);
  });
});
