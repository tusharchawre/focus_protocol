import { Database } from 'bun:sqlite';
import { expect, test } from 'bun:test';

import { migrations } from './schema';

/** Runs migrations up to (not including) index `until` on a fresh in-memory database. */
async function migrate(raw: Database, from: number, until: number) {
  for (const m of migrations.slice(from, until)) {
    if (typeof m === 'string') raw.exec(m);
    else
      await m({
        execAsync: async (sql: string) => void raw.exec(sql),
        getAllAsync: async (sql: string) => raw.query(sql).all(),
      } as never);
  }
}

const V11 = 10;
const setting = (raw: Database, key: string) =>
  (raw.query('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | null)
    ?.value ?? null;

test('v11 carries "earned after 14:30" over as minutes after the wake target', async () => {
  const raw = new Database(':memory:');
  await migrate(raw, 0, V11);
  raw.exec(
    `INSERT INTO settings (key, value) VALUES ('earnedAfterTime', '"14:30"'), ('wakeTarget', '"10:00"')`,
  );
  await migrate(raw, V11, V11 + 1);
  expect(setting(raw, 'earnedAfterWakeMin')).toBe('270');
  expect(setting(raw, 'earnedAfterTime')).toBeNull();
});

test('v11 on the defaults gives 120, and does nothing on a fresh database', async () => {
  const defaults = new Database(':memory:');
  await migrate(defaults, 0, V11);
  defaults.exec(`INSERT INTO settings (key, value) VALUES ('earnedAfterTime', '"13:00"')`);
  await migrate(defaults, V11, V11 + 1);
  expect(setting(defaults, 'earnedAfterWakeMin')).toBe('120');

  const fresh = new Database(':memory:');
  await migrate(fresh, 0, V11 + 1);
  expect(setting(fresh, 'earnedAfterWakeMin')).toBeNull();
});

test('v12 adds append-only answers and day marks, and the new settings', async () => {
  const raw = new Database(':memory:');
  await migrate(raw, 0, 12);
  raw.exec(
    `INSERT INTO focus_confirmation (day, window_start, window_end, decision, created_at)
     VALUES ('2026-10-15', 1, 2, 'focus', 3)`,
  );
  raw.exec(`INSERT INTO day_mark (day, type, created_at) VALUES ('2026-10-15', 'sick', 1)`);
  expect(() => raw.exec('UPDATE focus_confirmation SET decision = "not"')).toThrow();
  expect(() => raw.exec('DELETE FROM day_mark')).toThrow();
  expect(() =>
    raw.exec(`INSERT INTO day_mark (day, type, created_at) VALUES ('2026-10-15', 'holiday', 1)`),
  ).toThrow();
  expect(setting(raw, 'unconfirmedMinMin')).toBe('30');
  expect(setting(raw, 'priceLabsBlock')).toBe('{"start":"12:00","end":"18:00"}');
});
