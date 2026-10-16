import { expect, test } from 'bun:test';

import { migrations } from '../schema';
import { testDb } from './test-db';

test('an empty database migrates to the latest version with intact keys', async () => {
  const { raw } = await testDb();
  expect((raw.query('PRAGMA user_version').get() as { user_version: number }).user_version).toBe(
    migrations.length,
  );
  expect(raw.query('PRAGMA foreign_key_check').all()).toEqual([]);
  expect(raw.query('PRAGMA integrity_check').get()).toEqual({ integrity_check: 'ok' });
});
