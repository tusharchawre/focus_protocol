// Migrates a copy of a real database (never the file itself) with the app's own runner, then
// checks foreign keys and integrity. Usage: bun scripts/check-migrations.ts <path/to/db>

import { Database } from 'bun:sqlite';
import { copyFileSync, existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { migrations } from '../src/db/schema';
import { adapt } from '../src/db/testing/test-db';
import { migrate } from '../src/db/migrate';

const source = process.argv[2];
if (!source || !existsSync(source)) {
  console.error('Usage: bun scripts/check-migrations.ts <path/to/db>');
  process.exit(1);
}
const dir = mkdtempSync(join(tmpdir(), 'fp-migrate-'));
const copy = join(dir, 'copy.db');
copyFileSync(source, copy);
for (const ext of ['-wal', '-shm']) {
  if (existsSync(source + ext)) copyFileSync(source + ext, copy + ext);
}

const raw = new Database(copy);
const version = () =>
  (raw.query('PRAGMA user_version').get() as { user_version: number }).user_version;
const counts = () =>
  Object.fromEntries(
    (
      raw
        .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
        .all() as { name: string }[]
    ).map(({ name }) => [
      name,
      (raw.query(`SELECT COUNT(*) AS n FROM "${name}"`).get() as { n: number }).n,
    ]),
  );

const before = { version: version(), rows: counts() };
const started = performance.now();
await migrate(adapt(raw));
const ms = Math.round(performance.now() - started);
const after = { version: version(), rows: counts() };
const broken = raw.query('PRAGMA foreign_key_check').all();
const integrity = (raw.query('PRAGMA integrity_check').get() as { integrity_check: string })
  .integrity_check;

const lost = Object.entries(before.rows).filter(([t, n]) => (after.rows[t] ?? 0) < n);
console.log(`v${before.version} → v${after.version} (latest v${migrations.length}) in ${ms} ms`);
console.log(`foreign_key_check: ${broken.length === 0 ? 'ok' : JSON.stringify(broken)}`);
console.log(`integrity_check: ${integrity}`);
console.log(`rows lost: ${lost.length === 0 ? 'none' : JSON.stringify(lost)}`);
console.log(`rows: ${JSON.stringify(after.rows)}`);
const ok =
  after.version === migrations.length &&
  broken.length === 0 &&
  integrity === 'ok' &&
  lost.length === 0;
process.exit(ok ? 0 : 1);
