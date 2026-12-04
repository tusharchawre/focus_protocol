import { Database } from 'bun:sqlite';
import { describe, expect, test } from 'bun:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { migrate } from '../src/db/migrate';
import { adapt } from '../src/db/testing/test-db';
import { MacActivity, PRIVATE_HIT } from './activity';

const NOW = Date.parse('2026-12-01T10:00:00Z'); // 15:30 in Kolkata: outside 22:00–00:00

async function setup() {
  const db = new Database(':memory:');
  await migrate(adapt(db));
  db.exec(`INSERT INTO settings (key, value) VALUES ('timeZone', '"Asia/Kolkata"')
           ON CONFLICT(key) DO UPDATE SET value = excluded.value`);
  const dir = mkdtempSync(join(tmpdir(), 'fp-activity-'));
  const act = new MacActivity(db, join(dir, 'blocks.jsonl'), 'http://127.0.0.1:47300');
  const events = () =>
    db.query("SELECT kind, app FROM device_event WHERE device = 'mac' ORDER BY id").all();
  return { db, act, events };
}

describe("the Mac's tracker and blocker", () => {
  test('apps and sites become Mac events; a blocked site gets the block page', async () => {
    const { act, events } = await setup();
    expect(act.handle({ kind: 'app', app: 'com.apple.dt.Xcode', name: 'Xcode' }, NOW)).toEqual({});
    const brave = { kind: 'app' as const, app: 'com.brave.Browser', name: 'Brave', browser: true };
    expect(act.handle({ ...brave, url: 'https://www.youtube.com/watch?v=1' }, NOW)).toEqual({
      block: {
        kind: 'site',
        name: 'youtube.com',
        page: 'http://127.0.0.1:47300/blocked?site=youtube.com',
      },
    });
    // The block page itself is the browser, not a site; nothing to block.
    expect(
      act.handle({ ...brave, url: 'http://127.0.0.1:47300/blocked?site=youtube.com' }, NOW),
    ).toEqual({});
    act.handle({ kind: 'lock' }, NOW);
    expect(events()).toEqual([
      { kind: 'app_fg', app: 'com.apple.dt.Xcode' },
      { kind: 'app_bg', app: 'com.apple.dt.Xcode' },
      { kind: 'app_fg', app: 'youtube.com' },
      { kind: 'app_bg', app: 'youtube.com' },
      { kind: 'app_fg', app: 'com.brave.Browser' },
      { kind: 'app_bg', app: 'com.brave.Browser' },
      { kind: 'screen_off', app: null },
    ]);
    expect(act.blocksToday(NOW)).toBe(1);
  });

  test("a Mac app on the blocker's list is blocked by its id", async () => {
    const { db, act } = await setup();
    const blocker = { ...act.blocker(), apps: ['com.valvesoftware.steam'] };
    db.query("INSERT INTO settings (key, value) VALUES ('blocker', ?)").run(
      JSON.stringify(blocker),
    );
    expect(
      act.handle({ kind: 'app', app: 'com.valvesoftware.steam', name: 'Steam' }, NOW),
    ).toMatchObject({
      block: { kind: 'app', name: 'Steam' },
    });
  });
});

describe('what a browser is playing', () => {
  test('a playing site is its own track; a blocked one names its window; stops when it stops', async () => {
    const { db, act } = await setup();
    const media = () =>
      db.query("SELECT kind, app FROM device_event WHERE device = 'mac-media' ORDER BY id").all();
    const brave = { app: 'com.brave.Browser', name: 'Brave' };
    // Allowed now: a lecture plays in window 2, behind a docs tab in window 1.
    expect(
      act.media(
        { playing: true, ...brave, urls: ['https://docs.rs/x', 'https://nptel.ac.in/v'] },
        NOW,
      ),
    ).toEqual({});
    // The same again: nothing new recorded.
    act.media(
      { playing: true, ...brave, urls: ['https://docs.rs/x', 'https://nptel.ac.in/v'] },
      NOW,
    );
    expect(media()).toEqual([{ kind: 'app_fg', app: 'docs.rs' }]);
    // A blocked site playing in window 2 wins, and gets the block page there.
    expect(
      act.media(
        { playing: true, ...brave, urls: ['https://docs.rs/x', 'https://www.youtube.com/watch'] },
        NOW + 1000,
      ),
    ).toMatchObject({ block: { name: 'youtube.com', window: 2 } });
    act.media({ playing: false }, NOW + 2000);
    expect(media()).toEqual([
      { kind: 'app_fg', app: 'docs.rs' },
      { kind: 'app_bg', app: 'docs.rs' },
      { kind: 'app_fg', app: 'youtube.com' },
      { kind: 'app_bg', app: 'youtube.com' },
    ]);
  });
});

describe('private (incognito) windows', () => {
  test("a private tab counts as the browser; it's still blocked, without the site's name", async () => {
    const { act, events } = await setup();
    const brave = { kind: 'app' as const, app: 'com.brave.Browser', name: 'Brave', browser: true };
    expect(act.handle({ ...brave, url: 'https://docs.rs/x', private: true }, NOW)).toEqual({});
    expect(
      act.handle({ ...brave, url: 'https://www.youtube.com/watch?v=1', private: true }, NOW),
    ).toMatchObject({ block: { name: 'youtube.com' } });
    act.handle({ kind: 'lock' }, NOW);
    expect(events()).toEqual([
      { kind: 'app_fg', app: 'com.brave.Browser' },
      { kind: 'app_bg', app: 'com.brave.Browser' },
      { kind: 'screen_off', app: null },
    ]);
    expect(act.hits().map((h) => h.site)).toEqual([PRIVATE_HIT]);
  });

  test('a private window playing is not recorded, but a blocked one is still blocked', async () => {
    const { db, act } = await setup();
    const media = () =>
      db.query("SELECT kind, app FROM device_event WHERE device = 'mac-media' ORDER BY id").all();
    const brave = { app: 'com.brave.Browser', name: 'Brave' };
    act.media({ playing: true, ...brave, urls: ['https://secret.example/'], private: [true] }, NOW);
    // A normal window behind the private one is what's recorded.
    act.media(
      {
        playing: true,
        ...brave,
        urls: ['https://secret.example/', 'https://docs.rs/x'],
        private: [true, false],
      },
      NOW + 1000,
    );
    expect(
      act.media(
        { playing: true, ...brave, urls: ['https://www.youtube.com/watch'], private: [true] },
        NOW + 2000,
      ),
    ).toMatchObject({ block: { name: 'youtube.com', window: 1 } });
    expect(media()).toEqual([
      { kind: 'app_fg', app: 'docs.rs' },
      { kind: 'app_bg', app: 'docs.rs' },
    ]);
    expect(act.hits().map((h) => h.site)).toEqual([PRIVATE_HIT]);
  });
});
