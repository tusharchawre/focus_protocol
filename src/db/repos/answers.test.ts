import { Database } from 'bun:sqlite';
import { describe, expect, test } from 'bun:test';
import type { SQLiteDatabase } from 'expo-sqlite';

import { defaultSettings } from '@/settings/model';
import { dayTypeOf, decisionsInForce } from '@/tracking/focus';

import { migrations } from '../schema';
import {
  confirmWindow,
  loadConfirmations,
  loadDayMarks,
  markDay,
  undoConfirmation,
  undoDayMark,
} from './answers';
import { getHabitsForDay } from './day';

const DAY = '2026-10-15';
const at = (time: string, day = DAY) => Date.parse(`${day}T${time}:00Z`);
const settings = { ...defaultSettings(), timeZone: 'UTC' };

/** expo-sqlite's async API over bun:sqlite, migrated, with a Focus habit (quota 180). */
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
    `INSERT INTO habit (id, name, type, category, schedule_kind, quota, is_focus, created_at)
     VALUES (1, 'Focus', 'timed', 'growth', 'days', 180, 1, ${at('12:00', '2026-10-01')})`,
  );
  const db = {
    async runAsync(sql: string, ...params: unknown[]) {
      const result = raw.query(sql).run(...(params as never[]));
      return { lastInsertRowId: Number(result.lastInsertRowid), changes: result.changes };
    },
    async getFirstAsync(sql: string, ...params: unknown[]) {
      return raw.query(sql).get(...(params as never[]));
    },
    async getAllAsync(sql: string, ...params: unknown[]) {
      return raw.query(sql).all(...(params as never[]));
    },
  } as unknown as SQLiteDatabase;
  return { db, raw };
}

const afternoon = { start: at('12:00'), end: at('18:00') };

describe('answers', () => {
  test('confirm, then undo: the window is unanswered again; undo twice changes nothing', async () => {
    const { db } = await testDb();
    const id = await confirmWindow(db, { day: DAY, window: afternoon, decision: 'not' });
    expect(decisionsInForce(await loadConfirmations(db, DAY, DAY))).toHaveLength(1);
    await undoConfirmation(db, id);
    await undoConfirmation(db, id);
    const rows = await loadConfirmations(db, DAY, DAY);
    expect(rows).toHaveLength(2);
    expect(decisionsInForce(rows)).toEqual([]);
  });

  test('day marks: latest wins, undo goes back', async () => {
    const { db } = await testDb();
    await markDay(db, DAY, 'off', 1);
    const sick = await markDay(db, DAY, 'sick', 2);
    expect(dayTypeOf(await loadDayMarks(db, DAY, DAY), DAY)).toBe('sick');
    await undoDayMark(db, sick, 3);
    expect(dayTypeOf(await loadDayMarks(db, DAY, DAY), DAY)).toBe('off');
  });
});

describe('quotas and streaks', () => {
  test('confirmed focus fills the Focus quota; partial counts its minutes', async () => {
    const { db } = await testDb();
    await confirmWindow(db, { day: DAY, window: afternoon, decision: 'focus' });
    await confirmWindow(db, {
      day: '2026-10-14',
      window: { start: at('12:00', '2026-10-14'), end: at('18:00', '2026-10-14') },
      decision: 'partial',
      minutes: 120,
    });
    const [today] = await getHabitsForDay(db, DAY, settings);
    expect(today).toMatchObject({ value: 360, done: true });
    const [yesterday] = await getHabitsForDay(db, '2026-10-14', settings);
    expect(yesterday).toMatchObject({ value: 120, done: false });
  });

  test('a sick day keeps the streak and the freeze', async () => {
    const { db, raw } = await testDb();
    // Quota met 9–14 Oct and 16 Oct; Tue 13 Oct missed; Thu 15 Oct sick.
    for (const day of [
      '2026-10-09',
      '2026-10-10',
      '2026-10-11',
      '2026-10-12',
      '2026-10-14',
      '2026-10-16',
    ]) {
      raw.exec(
        `INSERT INTO habit_log (habit_id, day, value, source, ts) VALUES (1, '${day}', 180, 'tap', 0)`,
      );
    }
    expect((await getHabitsForDay(db, '2026-10-16', settings))[0].streak).toBe(2);
    await markDay(db, DAY, 'sick');
    expect((await getHabitsForDay(db, '2026-10-16', settings))[0].streak).toBe(6);
  });

  test('a day off pauses the focus habit only; the other habits still count', async () => {
    const { db, raw } = await testDb();
    raw.exec(
      `INSERT INTO habit (id, name, type, category, schedule_kind, created_at)
       VALUES (2, 'Reading', 'check', 'growth', 'days', ${at('12:00', '2026-10-01')})`,
    );
    // Both done 9–14 Oct and 16 Oct, except Tue 13 Oct; Thu 15 Oct off and not done.
    for (const day of ['2026-10-09', '2026-10-10', '2026-10-11', '2026-10-12', '2026-10-14']) {
      raw.exec(
        `INSERT INTO habit_log (habit_id, day, value, source, ts)
         VALUES (1, '${day}', 180, 'tap', 0), (2, '${day}', 1, 'tap', 0)`,
      );
    }
    await markDay(db, DAY, 'off');
    const [focus, reading] = await getHabitsForDay(db, DAY, settings);
    expect(focus).toMatchObject({ paused: true });
    expect(reading).toMatchObject({ paused: false });
    const next = await getHabitsForDay(db, '2026-10-16', settings);
    // Focus: the day off is passed over, the freeze still covers Tuesday.
    expect(next[0].streak).toBe(5);
    // Reading: the day off is a miss; it takes the week's freeze, so Tuesday breaks it.
    expect(next[1].streak).toBe(1);
  });
});

describe('Not Junk and phone-on checks', () => {
  test('an override stands until undone; undoing twice changes nothing', async () => {
    const { db } = await testDb();
    const { markNotJunk, undoNotJunk, loadJunkOverrides } = await import('./junk');
    const id = await markNotJunk(db, { day: DAY, app: 'com.instagram.android', sessionStart: 5 });
    expect(await loadJunkOverrides(db, DAY, DAY)).toMatchObject([
      { app: 'com.instagram.android', start: 5 },
    ]);
    await undoNotJunk(db, id);
    await undoNotJunk(db, id);
    expect(await loadJunkOverrides(db, DAY, DAY)).toEqual([]);
  });

  test('a check is saved with a skipped reason as null, and reads back for the journal', async () => {
    const { db } = await testDb();
    const { recordPhoneOnCheck, loadPhoneOnChecks } = await import('./junk');
    await recordPhoneOnCheck(db, {
      day: DAY,
      ts: 10,
      app: 'com.instagram.android',
      reason: null,
      action: 'continue',
      focusBeforeMin: 20,
      quotasDone: 2,
    });
    await recordPhoneOnCheck(db, {
      day: DAY,
      ts: 20,
      app: 'com.instagram.android',
      reason: 'groggy',
      action: 'session',
      focusBeforeMin: 20,
      quotasDone: 2,
    });
    expect((await loadPhoneOnChecks(db, DAY, DAY)).map((c) => [c.reason, c.action])).toEqual([
      [null, 'continue'],
      ['groggy', 'session'],
    ]);
  });
});
