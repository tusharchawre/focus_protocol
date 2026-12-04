import { describe, expect, test } from 'bun:test';

import { testDb } from '../db/testing/test-db';
import { apply, type Change, collect, seedMacIds } from './changes';
import { forMac, forPhone } from './ids';
import { MAC_FIRST_ID } from './tables';

type Db = Awaited<ReturnType<typeof testDb>>;

/** Everything one side has sent, applied on the other, the way the engine does it. */
async function send(from: Db, to: Db, since = 0, map = (c: Change) => c): Promise<number> {
  let next = since;
  for (;;) {
    const batch = await collect(from.db, next, 50);
    await to.db.withExclusiveTransactionAsync(async (tx) => {
      await apply(tx as never, batch.changes.map(map));
    });
    next = batch.next;
    if (!batch.more) return next;
  }
}
const toMac = (phone: Db, mac: Db, since = 0) => send(phone, mac, since, forMac);
const toPhone = (mac: Db, phone: Db, since = 0) => send(mac, phone, since, forPhone);

const habit = (db: Db, name: string) =>
  db.db.runAsync(
    "INSERT INTO habit (name, type, category, schedule_kind, created_at) VALUES (?, 'check', 'growth', 'days', 1)",
    name,
  );
const all = <T>(db: Db, sql: string) => db.db.getAllAsync<T>(sql);

describe('sync between a phone and a Mac database', () => {
  test('the first sync copies everything, ids and parents intact', async () => {
    const phone = await testDb();
    const mac = await testDb();
    await seedMacIds(mac.db, MAC_FIRST_ID);
    await habit(phone, 'Read');
    await phone.db.runAsync(
      "INSERT INTO habit_log (habit_id, day, value, source, ts) VALUES (1, '2026-12-01', 1, 'tap', 5)",
    );
    await phone.db.runAsync(
      "INSERT INTO device_event (device, kind, app, ts) VALUES ('phone', 'app_fg', 'com.brave.browser', 9)",
    );
    await toMac(phone, mac);
    expect(await all(mac, 'SELECT id, name FROM habit')).toEqual([{ id: 1, name: 'Read' }]);
    expect(await all(mac, 'SELECT habit_id, value FROM habit_log')).toEqual([
      { habit_id: 1, value: 1 },
    ]);
    expect(await all(mac, 'SELECT device, app FROM device_event')).toEqual([
      { device: 'phone', app: 'com.brave.browser' },
    ]);
    // Settings came across too (the defaults every database starts with).
    const settings = await all<{ n: number }>(mac, 'SELECT count(*) AS n FROM settings');
    expect(settings[0].n).toBeGreaterThan(5);
  });

  test("the Mac's own rows are numbered from MAC_FIRST_ID and reach the phone", async () => {
    const phone = await testDb();
    const mac = await testDb();
    await seedMacIds(mac.db, MAC_FIRST_ID);
    await habit(phone, 'Read');
    await toMac(phone, mac);
    await habit(mac, 'Stretch');
    const macId = (await all<{ id: number }>(mac, "SELECT id FROM habit WHERE name = 'Stretch'"))[0]
      .id;
    expect(macId).toBe(MAC_FIRST_ID + 1);
    await toPhone(mac, phone);
    expect(await all(phone, 'SELECT id, name FROM habit ORDER BY id')).toEqual([
      { id: -1, name: 'Stretch' },
      { id: 1, name: 'Read' },
    ]);
    // A new phone habit still gets a small id after the Mac's arrived.
    await habit(phone, 'Walk');
    expect(
      (await all<{ id: number }>(phone, "SELECT id FROM habit WHERE name = 'Walk'"))[0].id,
    ).toBe(2);
  });

  test('applied changes are never sent back', async () => {
    const phone = await testDb();
    const mac = await testDb();
    await habit(phone, 'Read');
    await toMac(phone, mac);
    const back = await collect(mac.db, 0);
    expect(back.changes.filter((c) => c.tbl === 'habit')).toEqual([]);
  });

  test('the latest edit wins, either way round', async () => {
    const phone = await testDb();
    const mac = await testDb();
    await habit(phone, 'Read');
    const pushed = await toMac(phone, mac);
    // Mac renames first, the phone later: the phone's name wins on both.
    await mac.db.runAsync("UPDATE habit SET name = 'Read (mac)' WHERE id = 1");
    await Bun.sleep(5);
    await phone.db.runAsync("UPDATE habit SET name = 'Read 30m' WHERE id = 1");
    await toPhone(mac, phone);
    await toMac(phone, mac, pushed);
    expect(await all(phone, 'SELECT name FROM habit')).toEqual([{ name: 'Read 30m' }]);
    expect(await all(mac, 'SELECT name FROM habit')).toEqual([{ name: 'Read 30m' }]);
  });

  test('deletes reach the other side', async () => {
    const phone = await testDb();
    const mac = await testDb();
    await phone.db.runAsync(
      "INSERT INTO routine (name, sort_order, trigger) VALUES ('Wake up', 1, 'wake_up')",
    );
    const pushed = await toMac(phone, mac);
    await phone.db.runAsync('DELETE FROM routine');
    await toMac(phone, mac, pushed);
    expect(await all(mac, 'SELECT * FROM routine')).toEqual([]);
  });

  test('app tags match by app, whatever the id on each side', async () => {
    const phone = await testDb();
    const mac = await testDb();
    await seedMacIds(mac.db, MAC_FIRST_ID);
    await mac.db.runAsync(
      "INSERT INTO app_rule (app_or_domain, class) VALUES ('com.x', 'neutral')",
    );
    await Bun.sleep(5);
    await phone.db.runAsync("INSERT INTO app_rule (app_or_domain, class) VALUES ('com.x', 'junk')");
    await toMac(phone, mac);
    expect(await all(mac, "SELECT class FROM app_rule WHERE app_or_domain = 'com.x'")).toEqual([
      { class: 'junk' },
    ]);
  });

  test('a failed batch changes nothing', async () => {
    const mac = await testDb();
    const bad: Change[] = [
      {
        tbl: 'routine',
        rid: '7',
        op: 'up',
        at: 1,
        row: { id: 7, name: 'A', sort_order: 1, trigger: 'wake_up' },
      },
      {
        tbl: 'habit_log',
        rid: '9',
        op: 'up',
        at: 1,
        row: { id: 9, habit_id: 999, day: '2026-12-01', value: 1, source: 'tap', ts: 1 },
      },
    ];
    await expect(
      mac.db.withExclusiveTransactionAsync(async (tx) => {
        await apply(tx as never, bad);
      }),
    ).rejects.toThrow();
    expect(await all(mac, 'SELECT * FROM routine')).toEqual([]);
    expect(await all(mac, 'SELECT applying FROM sync_flag')).toEqual([{ applying: 0 }]);
  });

  test('the phone edits a Mac row under its negative id; the Mac gets its own id back', async () => {
    const phone = await testDb();
    const mac = await testDb();
    await seedMacIds(mac.db, MAC_FIRST_ID);
    await habit(mac, 'Stretch');
    await toPhone(mac, phone);
    await Bun.sleep(5);
    await phone.db.runAsync("UPDATE habit SET name = 'Stretch 10m' WHERE id = -1");
    await phone.db.runAsync(
      "INSERT INTO habit_log (habit_id, day, value, source, ts) VALUES (-1, '2026-12-01', 1, 'tap', 5)",
    );
    await toMac(phone, mac);
    expect(await all(mac, 'SELECT id, name FROM habit')).toEqual([
      { id: MAC_FIRST_ID + 1, name: 'Stretch 10m' },
    ]);
    expect(await all(mac, 'SELECT id, habit_id FROM habit_log')).toEqual([
      { id: 1, habit_id: MAC_FIRST_ID + 1 },
    ]);
  });
});

describe('deleting Mac history', () => {
  test("a Mac event deleted on the Mac is deleted on the phone; the phone's own events can't be", async () => {
    const phone = await testDb();
    const mac = await testDb();
    await seedMacIds(mac.db, MAC_FIRST_ID);
    await mac.db.runAsync(
      "INSERT INTO device_event (device, kind, app, ts) VALUES ('mac', 'app_fg', 'site.example', 9), ('mac', 'app_fg', 'docs.rs', 10)",
    );
    await phone.db.runAsync(
      "INSERT INTO device_event (device, kind, app, ts) VALUES ('phone', 'app_fg', 'com.brave.browser', 11)",
    );
    const since = await toPhone(mac, phone);
    // Deleted on the Mac the way it's done there: no direct deletes outside sync.
    await expect(
      mac.db.runAsync("DELETE FROM device_event WHERE app = 'site.example'"),
    ).rejects.toThrow('append-only');
    const row = (
      await all<{ id: number }>(mac, "SELECT id FROM device_event WHERE app = 'site.example'")
    )[0];
    await mac.db.execAsync('UPDATE sync_flag SET applying = 1');
    await mac.db.runAsync('DELETE FROM device_event WHERE id = ?', row.id);
    await mac.db.execAsync('UPDATE sync_flag SET applying = 0');
    await mac.db.runAsync(
      "INSERT INTO sync_change (tbl, rid, op, at) VALUES ('device_event', ?, 'del', ?)",
      String(row.id),
      Date.now() + 1000,
    );
    await toPhone(mac, phone, since);
    expect(await all(phone, 'SELECT device, app FROM device_event ORDER BY ts')).toEqual([
      { device: 'mac', app: 'docs.rs' },
      { device: 'phone', app: 'com.brave.browser' },
    ]);
    await expect(
      phone.db.runAsync("DELETE FROM device_event WHERE device = 'phone'"),
    ).rejects.toThrow('append-only');
  });
});
