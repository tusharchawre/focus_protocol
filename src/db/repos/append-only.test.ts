import { describe, expect, test } from 'bun:test';

import { testDb } from '../testing/test-db';
import { confirmWindow, markDay, undoConfirmation, undoDayMark } from './answers';
import { setQuotaFrom } from './habits';
import { markNotJunk, undoNotJunk } from './junk';
import { logHabit, undoLog } from './logs';
import { setJunkReason } from './reasons';

const DAY = '2026-10-15';

/** Every table where history is never changed: its rows can be added, never updated or removed. */
const APPEND_ONLY = [
  'habit_log',
  'device_event',
  'focus_confirmation',
  'day_mark',
  'junk_override',
  'phone_on_check',
  'journal_entry',
  'habit_quota_change',
  'first_junk_reason',
];

async function seeded() {
  const { db, raw } = await testDb();
  raw.exec(
    `INSERT INTO habit (id, name, type, category, schedule_kind, created_at)
     VALUES (1, 'Water', 'check', 'maintenance', 'days', 0)`,
  );
  return { db, raw };
}

describe('append-only tables', () => {
  test('every append-only table refuses UPDATE and DELETE', async () => {
    const { db, raw } = await seeded();
    await logHabit(db, 1, DAY, { value: 1 });
    raw.exec(`INSERT INTO device_event (device, kind, ts) VALUES ('phone', 'screen_on', 1)`);
    await confirmWindow(db, { day: DAY, window: { start: 1, end: 2 }, decision: 'focus' });
    await markDay(db, DAY, 'sick');
    await markNotJunk(db, { day: DAY, app: 'a', sessionStart: 1 });
    // History only: nothing writes phone-on checks since the check was removed.
    raw.exec(
      `INSERT INTO phone_on_check (day, ts, app, reason, action, focus_before_min, quotas_done)
       VALUES ('${DAY}', 1, 'a', 'groggy', 'continue', 0, 0)`,
    );
    raw.exec(
      `INSERT INTO journal_entry (type, text, source, day, ts) VALUES ('rule', 'r', 'typed', '${DAY}', 1)`,
    );
    await setQuotaFrom(db, 1, DAY, 3);
    await setJunkReason(db, { day: DAY, reason: 'bored', junkAt: 1, app: 'a', dayEnd: 2, now: 1 });
    const tables = (
      raw
        .query("SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE '%_no_update'")
        .all() as { name: string }[]
    ).map((t) => t.name.replace('_no_update', ''));
    expect(tables.sort()).toEqual([...APPEND_ONLY].sort());
    for (const table of APPEND_ONLY) {
      expect((raw.query(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n).toBe(1);
      expect(() => raw.exec(`UPDATE ${table} SET id = id`)).toThrow('append-only');
      expect(() => raw.exec(`DELETE FROM ${table}`)).toThrow('append-only');
    }
  });
});

describe('reversals', () => {
  test('undoing a log twice at once writes one reversal and never throws', async () => {
    const { db, raw } = await seeded();
    const id = await logHabit(db, 1, DAY, { value: 1 });
    const results = await Promise.all([undoLog(db, id), undoLog(db, id)]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(raw.query('SELECT SUM(value) AS t FROM habit_log').get()).toEqual({ t: 0 });
  });

  test('a reversal itself cannot be reversed', async () => {
    const { db, raw } = await seeded();
    const id = await logHabit(db, 1, DAY, { value: 1 });
    await undoLog(db, id);
    const reversal = (
      raw.query('SELECT id FROM habit_log WHERE reverts_id = ?').get(id) as {
        id: number;
      }
    ).id;
    expect(await undoLog(db, reversal)).toBe(false);

    const answer = await confirmWindow(db, {
      day: DAY,
      window: { start: 1, end: 2 },
      decision: 'focus',
    });
    await Promise.all([undoConfirmation(db, answer), undoConfirmation(db, answer)]);
    const mark = await markDay(db, DAY, 'off');
    await Promise.all([undoDayMark(db, mark), undoDayMark(db, mark)]);
    const override = await markNotJunk(db, { day: DAY, app: 'a', sessionStart: 1 });
    await Promise.all([undoNotJunk(db, override), undoNotJunk(db, override)]);
    for (const table of ['focus_confirmation', 'day_mark', 'junk_override']) {
      expect((raw.query(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n).toBe(2);
      // Reversing the reversal does nothing.
      const rev = (
        raw.query(`SELECT id FROM ${table} WHERE reverses_id IS NOT NULL`).get() as {
          id: number;
        }
      ).id;
      if (table === 'focus_confirmation') await undoConfirmation(db, rev);
      if (table === 'day_mark') await undoDayMark(db, rev);
      if (table === 'junk_override') await undoNotJunk(db, rev);
      expect((raw.query(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n).toBe(2);
    }
  });
});
