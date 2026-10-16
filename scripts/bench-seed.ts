// Seeds a scratch database (a file, WAL, like the app) with 90 days of habits, phone events,
// focus sessions, checks and journal entries, for scripts/bench.ts.

import { Database } from 'bun:sqlite';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { migrate } from '../src/db/migrate';
import { getSettings } from '../src/db/repos/settings';
import { adapt } from '../src/db/testing/test-db';
import { addDays, dayOf, timestampAt } from '../src/time';

export const NOW = Date.parse('2026-10-16T15:00:00Z');

export async function seedBench({ heavy = false } = {}) {
  const DAYS = 90;
  const HEAVY = heavy;
  const MIN = 60_000;

  const dir = mkdtempSync(join(tmpdir(), 'fp-bench-'));
  const raw = new Database(join(dir, 'bench.db'));
  const db = adapt(raw);
  await migrate(db);
  raw.exec(`INSERT OR REPLACE INTO settings (key, value) VALUES ('timeZone', '"UTC"')`);
  const settings = await getSettings(db);
  const config = { boundaryHour: settings.dayBoundaryHour, timeZone: settings.timeZone };
  const today = dayOf(NOW, config);
  const first = addDays(today, -DAYS);

  let seed = 7;
  const r = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
  const int = (lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));

  const JUNK = ['com.instagram.android', 'com.google.android.youtube', 'com.reddit.frontpage'];
  const OTHER = ['com.whatsapp', 'com.google.android.gm', 'com.spotify.music', 'com.brave.browser'];
  const created = Date.parse(`${first}T12:00:00Z`);
  const hasJournal =
    raw.query("SELECT 1 FROM sqlite_master WHERE name = 'journal_entry'").get() !== null;
  raw.transaction(() => {
    for (const app of JUNK)
      raw
        .query('INSERT OR IGNORE INTO app_rule (app_or_domain, class) VALUES (?, ?)')
        .run(app, 'junk');
    const habits: [string, string, string, number | null, string | null][] = [
      ['Focus', 'timed', 'growth', 180, null],
      ['Reading', 'timed', 'growth', 30, null],
      ['Music', 'timed', 'growth', 45, null],
      ['AI course', 'timed', 'growth', 60, null],
      ['Pages', 'count', 'growth', 20, null],
      ['No Junk until work', 'avoid', 'growth', null, 'no_junk_until_work'],
      ['Phone off by 04:00', 'avoid', 'growth', null, 'bedtime_off'],
      ...[
        'Water',
        'Multivitamin',
        'Face wash',
        'Skin care',
        'Walk',
        'Hair care',
        'Floss',
        'Stretch',
      ].map((n): [string, string, string, number | null, string | null] => [
        n,
        'check',
        'maintenance',
        null,
        null,
      ]),
    ];
    habits.forEach(([name, type, category, quota, auto], i) =>
      raw
        .query(
          `INSERT INTO habit (name, type, category, schedule_kind, schedule_days, quota, auto_check, is_focus, sort_order, created_at)
           VALUES (?, ?, ?, 'days', 127, ?, ?, ?, ?, ?)`,
        )
        .run(name, type, category, quota, auto, i === 0 ? 1 : 0, i, created),
    );
    const log = raw.query(
      'INSERT INTO habit_log (habit_id, day, value, source, ts, reverts_id) VALUES (?, ?, ?, ?, ?, ?)',
    );
    const event = raw.query(
      'INSERT OR IGNORE INTO device_event (device, kind, ts, app) VALUES (?, ?, ?, ?)',
    );
    const session = raw.query(
      'INSERT INTO session (habit_id, start, "end", paused_ms, energy, note) VALUES (?, ?, ?, 0, ?, ?)',
    );
    for (let d = 0; d <= DAYS; d++) {
      const day = addDays(first, d);
      const dayStart = timestampAt(day, '04:00', config);
      // Habits: most done, some undone and redone.
      for (let h = 1; h <= habits.length; h++) {
        if (r() < 0.7) {
          const [, type, , quota] = habits[h - 1];
          const value =
            type === 'avoid' ? (r() < 0.75 ? 1 : -1) : type === 'check' ? 1 : (quota ?? 1);
          const id = Number(
            log.run(h, day, value, 'tap', dayStart + 8 * 3600_000, null).lastInsertRowid,
          );
          if (r() < 0.1) log.run(h, day, -value, 'tap', dayStart + 9 * 3600_000, id);
        }
      }
      // Phone: ~120 uses from 20:00 the evening before through the night, with a sleep gap.
      let t = dayStart - 8 * 3600_000;
      const sleepFrom = dayStart - int(1, 3) * 3600_000;
      const sleepTo = dayStart + int(3, 6) * 3600_000;
      while (t < dayStart + 24 * 3600_000) {
        if (t > sleepFrom && t < sleepTo) t = sleepTo;
        const app = r() < 0.4 ? JUNK[int(0, 2)] : OTHER[int(0, 3)];
        const len = (HEAVY ? int(1, 6) : int(1, 25)) * MIN;
        event.run('phone', 'screen_on', t, null);
        event.run('phone', 'unlock', t + 500, null);
        event.run('phone', 'app_fg', t + 1000, app);
        event.run('phone', 'app_bg', t + len, app);
        event.run('phone', 'screen_off', t + len + 1000, null);
        t += len + (HEAVY ? int(1, 8) : int(2, 30)) * MIN;
      }
      // Focus: two sessions a day, one with a note.
      for (const [h, m] of [
        [13, 90],
        [19, 60],
      ]) {
        const start = dayStart + (h - 4) * 3600_000;
        session.run(1, start, start + m * MIN, int(1, 5), r() < 0.5 ? 'went well' : null);
      }
      raw
        .query(
          `INSERT INTO phone_on_check (day, ts, app, reason, action, focus_before_min, quotas_done)
           VALUES (?, ?, ?, ?, 'continue', 0, 0)`,
        )
        .run(
          day,
          dayStart + 7 * 3600_000,
          JUNK[0],
          ['groggy', 'habit', 'bored', 'real'][int(0, 3)],
        );
      if (hasJournal)
        raw
          .query(
            `INSERT INTO journal_entry (type, text, source, day, ts) VALUES ('learning', ?, 'typed', ?, ?)`,
          )
          .run(`Note for ${day}`, day, dayStart + 10 * 3600_000);
      if (d % 9 === 0)
        raw
          .query(`INSERT INTO day_mark (day, type, created_at) VALUES (?, 'rest', ?)`)
          .run(day, dayStart);
    }
  })();

  const counts = Object.fromEntries(
    [
      'device_event',
      'habit_log',
      'session',
      ...(hasJournal ? ['journal_entry'] : []),
      'phone_on_check',
    ].map((t) => [t, (raw.query(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n]),
  );

  return { raw, db, settings, config, today, counts, DAYS };
}
