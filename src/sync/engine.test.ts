import { describe, expect, test } from 'bun:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { migrate } from '../db/migrate';
import { adapt, testDb } from '../db/testing/test-db';
import { pair, syncWithMac } from './engine';
import { MAC_FIRST_ID } from './tables';

process.env.FP_DATA_DIR = mkdtempSync(join(tmpdir(), 'fp-engine-'));
const mac = await import('../../mac/server');

describe('the phone syncing with the Mac server over HTTP', () => {
  test('both ways, Mac rows under negative ids on the phone', async () => {
    const macDb = mac.database('focus-protocol.db');
    await migrate(adapt(macDb));
    mac.seedMacIds(macDb);
    const server = mac.startSyncServer(0);
    const { db: phone } = await testDb();
    const habit = (name: string) =>
      `INSERT INTO habit (name, type, category, schedule_kind, created_at) VALUES ('${name}', 'check', 'growth', 'days', 1)`;

    await phone.runAsync(habit('Read'));
    await phone.runAsync(
      "INSERT INTO habit_log (habit_id, day, value, source, ts) VALUES (1, '2026-12-01', 1, 'tap', 5)",
    );
    await pair(phone, { ...mac.pairCode(), host: '127.0.0.1', port: server.port });
    expect(await syncWithMac(phone)).toMatchObject({ state: 'ok' });
    expect(macDb.query('SELECT id, name FROM habit').all()).toEqual([{ id: 1, name: 'Read' }]);
    expect(macDb.query('SELECT habit_id FROM habit_log').all()).toEqual([{ habit_id: 1 }]);

    macDb.exec(habit('Stretch'));
    expect(await syncWithMac(phone)).toMatchObject({ state: 'ok', received: 1 });
    expect(await phone.getAllAsync('SELECT id, name FROM habit ORDER BY id')).toEqual([
      { id: -1, name: 'Stretch' },
      { id: 1, name: 'Read' },
    ]);

    await Bun.sleep(5);
    await phone.runAsync("UPDATE habit SET name = 'Stretch 10m' WHERE id = -1");
    expect(await syncWithMac(phone)).toMatchObject({ state: 'ok' });
    expect(macDb.query('SELECT name FROM habit WHERE id = ?').get(MAC_FIRST_ID + 1)).toEqual({
      name: 'Stretch 10m',
    });
    // Nothing new on either side: a quiet sync.
    expect(await syncWithMac(phone)).toEqual({ state: 'ok', received: 0, sent: 0, full: false });

    // A row lost on the Mac without a trace (no change logged): the full sync puts it back,
    // and passes over everything that's already there.
    await phone.runAsync("INSERT INTO settings (key, value) VALUES ('probe', '\"x\"')");
    expect(await syncWithMac(phone)).toMatchObject({ state: 'ok', sent: 1, full: false });
    const probe = macDb.query("SELECT value FROM settings WHERE key = 'probe'");
    expect(probe.get()).toEqual({ value: '"x"' });
    macDb.exec(
      "UPDATE sync_flag SET applying = 1; DELETE FROM settings WHERE key = 'probe'; UPDATE sync_flag SET applying = 0",
    );
    expect(await syncWithMac(phone)).toMatchObject({ state: 'ok', sent: 0, full: false });
    expect(probe.get()).toBeNull();
    expect(await syncWithMac(phone, { full: true })).toMatchObject({ state: 'ok', full: true });
    expect(probe.get()).toEqual({ value: '"x"' });
    const peerLog = macDb.query("SELECT count(*) AS n FROM sync_change WHERE origin = 'peer'");
    const before = (peerLog.get() as { n: number }).n;
    expect(await syncWithMac(phone, { full: true })).toMatchObject({ state: 'ok', received: 0 });
    expect((peerLog.get() as { n: number }).n).toBe(before);
    server.stop(true);
  });

  test('a wrong token is refused, not retried as unreachable', async () => {
    const server = mac.startSyncServer(0);
    const { db: phone } = await testDb();
    await pair(phone, { ...mac.pairCode(), host: '127.0.0.1', port: server.port, token: 'nope' });
    expect(await syncWithMac(phone)).toMatchObject({ state: 'error', message: 'not paired' });
    server.stop(true);
  });
});
