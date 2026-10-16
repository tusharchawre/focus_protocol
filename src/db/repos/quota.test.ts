import { expect, test } from 'bun:test';

import { defaultSettings } from '@/settings/model';

import { testDb } from '../testing/test-db';
import { getHabitsForDay } from './day';
import { createHabit, getHabit, setQuotaFrom, updateHabit } from './habits';

const settings = { ...defaultSettings(), timeZone: 'UTC' };
const config = { boundaryHour: 4, timeZone: 'UTC' };
const MON = '2026-10-12';
const FRI = '2026-10-16';
const NEXT_MON = '2026-10-19';

test('a quota edit applies from today on; earlier days keep theirs', async () => {
  const { db, raw } = await testDb();
  const id = await createHabit(
    db,
    {
      name: 'Reading',
      type: 'timed',
      category: 'growth',
      schedule: { kind: 'days', days: 127 },
      quota: 30,
    },
    Date.parse('2026-10-01T12:00:00Z'),
  );
  raw.exec(
    `INSERT INTO habit_log (habit_id, day, value, source, ts) VALUES (${id}, '${MON}', 20, 'tap', 1)`,
  );
  const habit = (await getHabit(db, id, config))!;
  await updateHabit(db, id, { ...habit, quota: 20 }, FRI);
  // Saving again without a change writes nothing.
  await updateHabit(db, id, { ...habit, quota: 20 }, FRI);
  expect(raw.query('SELECT COUNT(*) AS n FROM habit_quota_change').get()).toEqual({ n: 1 });

  const monday = (await getHabitsForDay(db, MON, settings)).find((h) => h.id === id)!;
  expect(monday).toMatchObject({ quota: 30, value: 20, done: false });
  const friday = (await getHabitsForDay(db, FRI, settings)).find((h) => h.id === id)!;
  expect(friday.quota).toBe(20);
  // The stored quota is the one it was created with.
  expect(raw.query('SELECT quota FROM habit WHERE id = ?').get(id)).toEqual({ quota: 30 });
});

test("next week's quota waits for next week", async () => {
  const { db } = await testDb();
  const id = await createHabit(
    db,
    {
      name: 'Music',
      type: 'timed',
      category: 'growth',
      schedule: { kind: 'days', days: 127 },
      quota: 45,
    },
    Date.parse('2026-10-01T12:00:00Z'),
  );
  await setQuotaFrom(db, id, NEXT_MON, 30);
  expect((await getHabitsForDay(db, FRI, settings)).find((h) => h.id === id)?.quota).toBe(45);
  expect((await getHabitsForDay(db, NEXT_MON, settings)).find((h) => h.id === id)?.quota).toBe(30);
});
