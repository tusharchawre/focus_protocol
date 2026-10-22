import { describe, expect, test } from 'bun:test';

import { createHabit, listHabits } from '@/db/repos/habits';
import { loadJournalRows } from '@/db/repos/journal';
import { testDb } from '@/db/testing/test-db';
import { standingEntries } from '@/journal/model';

import { applyImport, resolveImport } from './apply-import';
import { parseImport } from './import-format';

const config = { boundaryHour: 4, timeZone: 'UTC' };
const daily = { kind: 'days', days: 0b1111111 } as const;

async function setup() {
  const { db, raw } = await testDb();
  await createHabit(db, {
    name: 'Reading',
    type: 'timed',
    category: 'growth',
    quota: 30,
    schedule: daily,
  });
  await createHabit(db, {
    name: 'Music',
    type: 'timed',
    category: 'growth',
    quota: 45,
    schedule: daily,
  });
  await createHabit(db, { name: 'Water', type: 'check', category: 'maintenance', schedule: daily });
  return { db, raw };
}

const items = (json: string) => {
  const r = parseImport('```focus-import v1\n' + json + '\n```');
  if (!r.ok) throw new Error(r.errors.join('; '));
  return r.items;
};

describe('applying an import', () => {
  test('learnings, rules, a habit in a routine, a quota change and an archive', async () => {
    const { db, raw } = await setup();
    const list = items(
      JSON.stringify({
        items: [
          { type: 'learning', text: 'Mornings go better with the walk first' },
          { type: 'rule', text: 'Phone charges outside the bedroom' },
          {
            type: 'habit',
            name: 'Stretch',
            kind: 'check',
            category: 'maintenance',
            routine: 'wake_up',
            schedule: { days: ['mon', 'wed'] },
          },
          { type: 'quota', habit: 'reading', quota: 20, from: '2026-10-26' },
          { type: 'archive', habit: 'Music' },
        ],
      }),
    );
    const resolved = resolveImport(list, await listHabits(db, config, { includeArchived: true }));
    expect(resolved.ok).toBe(true);
    if (!resolved.ok) return;
    await applyImport(db, list, resolved.habitIds, { today: '2026-10-22', note: null });

    const entries = standingEntries(await loadJournalRows(db));
    expect(entries.map((e) => [e.type, e.text])).toEqual([
      ['learning', 'Mornings go better with the walk first'],
      ['rule', 'Phone charges outside the bedroom'],
    ]);
    const habits = await listHabits(db, config, { includeArchived: true, quotaDay: '2026-10-27' });
    const byName = new Map(habits.map((h) => [h.name, h]));
    expect(byName.get('Stretch')).toMatchObject({
      routineId: expect.any(Number),
      schedule: { kind: 'days', days: 0b101 },
    });
    expect(byName.get('Reading')?.quota).toBe(20);
    expect(byName.get('Music')?.archived).toBe(true);
    // The quota change is dated, so earlier days keep 30.
    expect(raw.query('SELECT from_day, quota FROM habit_quota_change').all()).toEqual([
      { from_day: '2026-10-26', quota: 20 },
    ]);
  });

  test('a reply that no longer fits is refused before anything is written', async () => {
    const { db } = await setup();
    const list = items(
      JSON.stringify({
        items: [
          { type: 'rule', text: 'Something' },
          { type: 'quota', habit: 'Gym', quota: 3 },
          { type: 'quota', habit: 'Water', quota: 2 },
          { type: 'habit', name: 'reading', kind: 'check', category: 'growth' },
        ],
      }),
    );
    const resolved = resolveImport(list, await listHabits(db, config));
    expect(resolved).toEqual({
      ok: false,
      errors: [
        'No habit called "Gym".',
        '"Water" has no quota (it\'s a check habit).',
        'A habit called "reading" already exists.',
      ],
    });
    expect(await loadJournalRows(db)).toEqual([]);
  });

  test('a write failing halfway leaves nothing behind', async () => {
    const { db, raw } = await setup();
    const list = items(
      JSON.stringify({
        items: [
          { type: 'rule', text: 'A' },
          { type: 'quota', habit: 'Reading', quota: 10 },
        ],
      }),
    );
    const resolved = resolveImport(list, await listHabits(db, config));
    if (!resolved.ok) throw new Error('unexpected');
    raw.exec('DROP TABLE habit_quota_change');
    await expect(
      applyImport(db, list, resolved.habitIds, { today: '2026-10-22', note: null }),
    ).rejects.toThrow();
    expect(await loadJournalRows(db)).toEqual([]);
  });
});
