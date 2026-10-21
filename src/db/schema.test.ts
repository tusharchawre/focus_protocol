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

test('v13 renames the protocol in place: same habit, same history, foreign keys intact', async () => {
  const raw = new Database(':memory:');
  raw.exec('PRAGMA foreign_keys = ON');
  await migrate(raw, 0, 12);
  raw.exec(`
    INSERT INTO habit (id, name, type, category, schedule_kind, auto_check, created_at)
      VALUES (7, 'Phone stays off until work is done', 'avoid', 'growth', 'days', 'off_until_work', 1),
             (8, 'Phone off by 04:00', 'avoid', 'growth', 'days', 'bedtime_off', 1);
    INSERT INTO habit_log (habit_id, day, value, source, ts) VALUES
      (7, '2026-10-01', 1, 'auto', 1), (7, '2026-10-02', -1, 'tap', 2);
    INSERT INTO app_rule (app_or_domain, class) VALUES
      ('com.brave.browser', 'junk'), ('com.instagram.android', 'junk');
  `);
  // As the runner does it: foreign keys off around a rebuilding step, checked, back on.
  const step = migrations[12];
  expect(typeof step !== 'string' && step.foreignKeysOff).toBe(true);
  raw.exec('PRAGMA foreign_keys = OFF');
  await migrate(raw, 12, 13);
  expect(raw.query('PRAGMA foreign_key_check').all()).toEqual([]);
  raw.exec('PRAGMA foreign_keys = ON');

  expect(raw.query('SELECT id, name, auto_check FROM habit ORDER BY id').all()).toEqual([
    { id: 7, name: 'No Junk until work is done', auto_check: 'no_junk_until_work' },
    { id: 8, name: 'Phone off by 04:00', auto_check: 'bedtime_off' },
  ]);
  expect(raw.query('SELECT habit_id, day, value FROM habit_log ORDER BY id').all()).toEqual([
    { habit_id: 7, day: '2026-10-01', value: 1 },
    { habit_id: 7, day: '2026-10-02', value: -1 },
  ]);
  // Logs still point at a real habit; a log for a missing one is still refused.
  expect(() =>
    raw.exec(
      `INSERT INTO habit_log (habit_id, day, value, source, ts) VALUES (99, 'd', 1, 'tap', 0)`,
    ),
  ).toThrow();
  expect(() => raw.exec(`UPDATE habit SET auto_check = 'off_until_work' WHERE id = 7`)).toThrow();

  expect(raw.query('SELECT app_or_domain, is_browser FROM app_rule ORDER BY 1').all()).toEqual([
    { app_or_domain: 'com.brave.browser', is_browser: 1 },
    { app_or_domain: 'com.instagram.android', is_browser: 0 },
  ]);
  expect(setting(raw, 'junkGraceMin')).toBe('3');
  raw.exec(
    `INSERT INTO phone_on_check (day, ts, app, reason, action, focus_before_min, quotas_done)
     VALUES ('2026-10-16', 1, 'x', NULL, 'continue', 0, 0)`,
  );
  expect(() => raw.exec('DELETE FROM phone_on_check')).toThrow();
  expect(() => raw.exec('UPDATE junk_override SET app = 1')).not.toThrow(); // no rows yet
});

test('v18 turns leave and rest marks into off, same ids, undo links intact', async () => {
  const raw = new Database(':memory:');
  raw.exec('PRAGMA foreign_keys = ON');
  await migrate(raw, 0, 17);
  raw.exec(`
    INSERT INTO day_mark (id, day, type, created_at, reverses_id) VALUES
      (1, '2026-10-10', 'leave', 1, NULL),
      (2, '2026-10-11', 'rest', 2, NULL),
      (3, '2026-10-11', 'rest', 3, 2),
      (4, '2026-10-12', 'sick', 4, NULL);
  `);
  const step = migrations[17];
  expect(typeof step !== 'string' && step.foreignKeysOff).toBe(true);
  raw.exec('PRAGMA foreign_keys = OFF');
  await migrate(raw, 17, 18);
  expect(raw.query('PRAGMA foreign_key_check').all()).toEqual([]);
  raw.exec('PRAGMA foreign_keys = ON');

  expect(raw.query('SELECT id, type, reverses_id FROM day_mark ORDER BY id').all()).toEqual([
    { id: 1, type: 'off', reverses_id: null },
    { id: 2, type: 'off', reverses_id: null },
    { id: 3, type: 'off', reverses_id: 2 },
    { id: 4, type: 'sick', reverses_id: null },
  ]);
  expect(() =>
    raw.exec(`INSERT INTO day_mark (day, type, created_at) VALUES ('2026-10-13', 'rest', 5)`),
  ).toThrow();
  expect(() =>
    raw.exec(
      `INSERT INTO day_mark (day, type, created_at, reverses_id) VALUES ('2026-10-13', 'off', 5, 99)`,
    ),
  ).toThrow();
  raw.exec(
    `INSERT INTO day_mark (day, type, created_at, reverses_id) VALUES ('2026-10-12', 'sick', 6, 4)`,
  );
  expect(() => raw.exec('DELETE FROM day_mark')).toThrow();
  expect(() => raw.exec(`UPDATE day_mark SET type = 'sick'`)).toThrow();
  expect(
    (raw.query(`SELECT sql FROM sqlite_master WHERE name = 'day_mark'`).get() as { sql: string })
      .sql,
  ).toContain('REFERENCES day_mark(id)');
});
