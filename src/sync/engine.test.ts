import { describe, expect, test } from 'bun:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { migrate } from '../db/migrate';
import { adapt, testDb } from '../db/testing/test-db';
import { pair, syncWithMac } from './engine';
import { mergeFromPageos, type ReadingPayload, readingOptions } from './reading';
import { book, HASH, phoneWithHabit, session } from '../db/testing/reading-fixtures';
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

  // After the test above, on the same Mac data.
  test('PageOS rows and pages cross over; the newer edit wins whichever arrives last', async () => {
    const macDb = mac.database('focus-protocol.db');
    await migrate(adapt(macDb));
    mac.seedMacIds(macDb);
    const sync = mac.startSyncServer(0);
    const api = mac.startServer(0);
    const phone = await phoneWithHabit();
    // A second phone on the same Mac as the test above: its logs mustn't reuse that one's ids.
    await phone.runAsync("INSERT INTO sqlite_sequence (name, seq) VALUES ('habit_log', 100)");
    await pair(phone, { ...mac.pairCode(), host: '127.0.0.1', port: sync.port });

    // Read on the phone: the session reaches FP on the phone, then the Mac.
    await mergeFromPageos(phone, { books: [book(100)], sessions: [session('p1', 7)] }, await readingOptions(phone));
    expect(await syncWithMac(phone)).toMatchObject({ state: 'ok' });
    const macLogs = () => macDb.query("SELECT value FROM habit_log WHERE source = 'auto'").all();
    expect(macLogs()).toEqual([{ value: 7 }]);

    // Read on the Mac (PageOS for Mac pushes to the loopback API) with a newer position.
    const base = `http://127.0.0.1:${api.port}/api/reading`;
    const push = await fetch(`${base}/push`, {
      method: 'POST',
      body: JSON.stringify({ books: [book(300, { progress: 0.8 })], sessions: [session('m1', 5)] }),
    });
    expect(await push.json()).toMatchObject({ ok: true, applied: 2, logged: 1 });
    // Meanwhile an older phone edit is made after it (FP-wise) but happened before.
    await mergeFromPageos(phone, { books: [book(250, { progress: 0.7 })] }, await readingOptions(phone));
    expect(await syncWithMac(phone)).toMatchObject({ state: 'ok' });
    expect(await phone.getFirstAsync('SELECT progress FROM reading_book')).toEqual({ progress: 0.8 });
    expect(macDb.query('SELECT progress FROM reading_book').get()).toEqual({ progress: 0.8 });
    // The Mac's log is on the phone once (under its phone id); the phone's own log once.
    expect(
      await phone.getAllAsync("SELECT value FROM habit_log WHERE source = 'auto' ORDER BY value"),
    ).toEqual([{ value: 5 }, { value: 7 }]);
    expect(await phone.getFirstAsync("SELECT habit_log_id FROM reading_session WHERE uid = 'm1'")).toEqual({
      habit_log_id: MAC_FIRST_ID - (macDb.query("SELECT habit_log_id AS id FROM reading_session WHERE uid = 'm1'").get() as { id: number }).id,
    });

    // PageOS for Mac pulls what changed, with the files the Mac has.
    const pulled = (await (await fetch(`${base}/pull?since=0`)).json()) as {
      payload: ReadingPayload;
      hashes: string[];
    };
    expect(pulled.payload.sessions?.map((s) => s.uid).sort()).toEqual(['m1', 'p1']);

    // Book files: only kept under their own SHA-256.
    const bytes = new TextEncoder().encode('not really an epub');
    const hash = new Bun.CryptoHasher('sha256').update(bytes).digest('hex');
    const auth = { authorization: `Bearer ${mac.pairCode().token}` };
    const wifi = `http://127.0.0.1:${sync.port}/sync/reading`;
    expect((await fetch(`${wifi}/file?hash=${HASH}`, { method: 'PUT', body: bytes, headers: auth })).status).toBe(422);
    expect((await fetch(`${wifi}/file?hash=${hash}`, { method: 'PUT', body: bytes, headers: auth })).status).toBe(200);
    expect(((await (await fetch(`${wifi}/files`, { headers: auth })).json()) as { hashes: string[] }).hashes).toContain(hash);
    expect(await (await fetch(`${base}/file?hash=${hash}`)).text()).toBe('not really an epub');
    expect((await fetch(`${wifi}/files`)).status).toBe(401);
    sync.stop(true);
    api.stop(true);
  });
});
