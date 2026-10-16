import { Database } from 'bun:sqlite';
import { expect, test } from 'bun:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { checkBackup, InvalidBackupError } from '../backup-check';
import { migrate } from '../migrate';
import { migrations } from '../schema';
import { adapt, testDb } from './test-db';

const V13 = 13;
const DAY = '2026-10-15';

const rows = (raw: Database, table: string) =>
  raw.query(`SELECT * FROM ${table} ORDER BY id`).all();

/** A database at `version` (an older app), with a habit and its logs. */
async function older(version: number) {
  const raw = new Database(':memory:');
  for (const m of migrations.slice(0, version)) {
    if (typeof m === 'string') raw.exec(m);
    else await m(adapt(raw) as never);
  }
  raw.exec(`PRAGMA user_version = ${version}`);
  raw.exec(
    `INSERT INTO habit (id, name, type, category, schedule_kind, quota, created_at)
       VALUES (1, 'Reading', 'timed', 'growth', 'days', 30, 0);
     INSERT INTO habit_log (habit_id, day, value, source, ts) VALUES (1, '${DAY}', 30, 'tap', 1);
     INSERT INTO habit_log (habit_id, day, value, source, ts, reverts_id)
       VALUES (1, '${DAY}', -30, 'tap', 2, 1);
     INSERT INTO day_mark (day, type, created_at) VALUES ('${DAY}', 'rest', 3);`,
  );
  return raw;
}

test('backup → restore round-trip: same rows, migrated, keys and append-only intact', async () => {
  const source = await older(V13);
  // Export: the snapshot the app makes (VACUUM INTO).
  const file = join(mkdtempSync(join(tmpdir(), 'fp-backup-')), 'backup.db');
  source.exec(`VACUUM INTO '${file}'`);
  const backup = new Database(file);
  await checkBackup(adapt(backup));

  // Restore: the backup's pages into the open database, then migrate it to this version.
  const { raw: target } = await testDb();
  target.exec(
    `INSERT INTO journal_entry (type, text, source, day, ts) VALUES ('rule', 'gone', 'typed', '${DAY}', 1)`,
  );
  const restored = Database.deserialize(backup.serialize());
  await migrate(adapt(restored));

  expect(
    (restored.query('PRAGMA user_version').get() as { user_version: number }).user_version,
  ).toBe(migrations.length);
  for (const table of ['habit_log', 'day_mark'])
    expect(rows(restored, table)).toEqual(rows(source, table));
  expect(rows(restored, 'journal_entry')).toEqual([]);
  expect(restored.query('PRAGMA foreign_key_check').all()).toEqual([]);
  expect(() => restored.exec('DELETE FROM habit_log')).toThrow('append-only');
  // Settings added since v13 got their defaults.
  expect(restored.query("SELECT value FROM settings WHERE key = 'recoveryScript'").get()).toEqual({
    value: '""',
  });
});

test('a newer backup, or a file that is not a backup, is refused', async () => {
  const newer = await older(V13);
  newer.exec(`PRAGMA user_version = ${migrations.length + 1}`);
  await expect(checkBackup(adapt(newer))).rejects.toThrow('newer version');
  const other = new Database(':memory:');
  other.exec('CREATE TABLE notes (id INTEGER)');
  await expect(checkBackup(adapt(other))).rejects.toBeInstanceOf(InvalidBackupError);
});
