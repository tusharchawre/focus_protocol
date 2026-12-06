// Versioned migrations. Append new entries; never edit a shipped one.
// Index + 1 is the schema version stored in PRAGMA user_version.

import type { SQLiteDatabase } from 'expo-sqlite';

import { dayOf, deviceTimeZone } from '@/time';

import { readingMigrationSql } from '../sync/reading';
import { syncMigrationSql } from '../sync/tables';

type MigrationDb = Pick<SQLiteDatabase, 'execAsync' | 'getAllAsync'>;

/**
 * Plain SQL, or a step that needs to look before it changes something. A step marked
 * `foreignKeysOff` rebuilds a table other tables point at: the runner turns foreign keys off
 * around its transaction (SQLite's documented way to change a constraint) and checks them after.
 */
type MigrationStep = ((db: MigrationDb) => Promise<void>) & { foreignKeysOff?: boolean };
type Migration = string | MigrationStep;

/** A step that rebuilds a table other tables reference (see MigrationStep). */
const rebuilding = (step: (db: MigrationDb) => Promise<void>): MigrationStep =>
  Object.assign(step, { foreignKeysOff: true });

/** Packages flagged as browsers when v13 runs (kept in step with KNOWN_BROWSERS). */
const V13_BROWSERS = [
  'com.brave.browser',
  'com.android.chrome',
  'org.mozilla.firefox',
  'com.microsoft.emmx',
  'com.opera.browser',
  'com.opera.mini.native',
  'com.sec.android.app.sbrowser',
  'com.duckduckgo.mobile.android',
  'com.vivaldi.browser',
  'com.kiwibrowser.browser',
];

export const migrations: Migration[] = [
  // v1: phone core tables.
  `
  -- User settings: one row per key, value is JSON. Defaults are inserted on first run.
  CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE routine (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    trigger TEXT NOT NULL CHECK (trigger IN ('wake_up', 'night', 'custom'))
  );

  CREATE TABLE habit (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    type TEXT NOT NULL CHECK (type IN ('check', 'timed', 'count', 'avoid')),
    category TEXT NOT NULL CHECK (category IN ('growth', 'maintenance')),
    pillar TEXT,
    routine_id INTEGER REFERENCES routine(id),
    sort_order INTEGER NOT NULL DEFAULT 0,
    schedule_kind TEXT NOT NULL CHECK (schedule_kind IN ('days', 'weekly')),
    schedule_days INTEGER NOT NULL DEFAULT 127, -- bitmask, Monday = bit 0
    times_per_week INTEGER,
    quota INTEGER, -- minutes (timed) or target (count)
    when_then TEXT,
    archived INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE activity_tag (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    habit_id INTEGER NOT NULL REFERENCES habit(id),
    name TEXT NOT NULL
  );

  -- Append-only. Undo inserts a reversal row (negative value, reverts_id set).
  CREATE TABLE habit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    habit_id INTEGER NOT NULL REFERENCES habit(id),
    day TEXT NOT NULL, -- logical day from dayOf(), 4 AM boundary
    value INTEGER NOT NULL,
    source TEXT NOT NULL CHECK (source IN ('tap', 'auto', 'session')),
    ts INTEGER NOT NULL,
    reverts_id INTEGER UNIQUE REFERENCES habit_log(id)
  );
  CREATE INDEX habit_log_habit_day ON habit_log (habit_id, day);

  CREATE TABLE session (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    habit_id INTEGER NOT NULL REFERENCES habit(id),
    tag_id INTEGER REFERENCES activity_tag(id),
    goal TEXT,
    start INTEGER NOT NULL,
    "end" INTEGER,
    paused_ms INTEGER NOT NULL DEFAULT 0,
    energy INTEGER CHECK (energy BETWEEN 1 AND 5),
    note TEXT,
    block_id INTEGER -- Protocol calendar block, v2
  );

  -- Append-only raw tracking from phone and Mac.
  CREATE TABLE device_event (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    device TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('shutdown', 'startup', 'unlock', 'app_fg', 'app_bg', 'window')),
    app TEXT,
    title TEXT,
    url TEXT,
    ts INTEGER NOT NULL
  );
  CREATE INDEX device_event_ts ON device_event (ts);

  CREATE TABLE app_rule (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    app_or_domain TEXT NOT NULL UNIQUE,
    class TEXT NOT NULL CHECK (class IN ('growth', 'neutral', 'junk')),
    context_override TEXT
  );

  CREATE TRIGGER habit_log_no_update BEFORE UPDATE ON habit_log
    BEGIN SELECT RAISE(ABORT, 'habit_log is append-only'); END;
  CREATE TRIGGER habit_log_no_delete BEFORE DELETE ON habit_log
    BEGIN SELECT RAISE(ABORT, 'habit_log is append-only'); END;
  CREATE TRIGGER device_event_no_update BEFORE UPDATE ON device_event
    BEGIN SELECT RAISE(ABORT, 'device_event is append-only'); END;
  CREATE TRIGGER device_event_no_delete BEFORE DELETE ON device_event
    BEGIN SELECT RAISE(ABORT, 'device_event is append-only'); END;
  `,

  // v2: a paused session remembers when it was paused, so pause survives an app restart.
  `
  ALTER TABLE session ADD COLUMN paused_at INTEGER;
  CREATE INDEX session_open ON session ("end");
  `,

  // v3: how a session's goal went, picked when ending it.
  `
  ALTER TABLE session ADD COLUMN goal_result TEXT CHECK (goal_result IN ('done', 'partly', 'not_yet'));
  `,

  // v4: a unit for count habits ("pages") and a time of day a protocol is checked ("22:00").
  `
  ALTER TABLE habit ADD COLUMN unit TEXT;
  ALTER TABLE habit ADD COLUMN check_at TEXT;
  `,

  // v5: "Delete permanently" is the one exception to append-only logs. A habit's logs can be
  // deleted only while its id is in allow_log_delete, which deleteHabitPermanently() fills
  // and empties inside a single transaction.
  `
  CREATE TABLE allow_log_delete (habit_id INTEGER PRIMARY KEY);
  DROP TRIGGER habit_log_no_delete;
  CREATE TRIGGER habit_log_no_delete BEFORE DELETE ON habit_log
    WHEN NOT EXISTS (SELECT 1 FROM allow_log_delete WHERE habit_id = OLD.habit_id)
    BEGIN SELECT RAISE(ABORT, 'habit_log is append-only'); END;
  `,

  // v6: an activity's tag names are unique (any case). Duplicates made by a double-firing
  // input are merged into the oldest one first; sessions pointing at a duplicate move over.
  `
  UPDATE session SET tag_id = (
    SELECT MIN(keep.id) FROM activity_tag dup, activity_tag keep
    WHERE dup.id = session.tag_id AND keep.habit_id = dup.habit_id
      AND keep.name = dup.name COLLATE NOCASE
  ) WHERE tag_id IS NOT NULL;
  DELETE FROM activity_tag WHERE id NOT IN (
    SELECT MIN(id) FROM activity_tag GROUP BY habit_id, name COLLATE NOCASE
  );
  CREATE UNIQUE INDEX activity_tag_unique_name ON activity_tag (habit_id, name COLLATE NOCASE);
  `,

  // v7: tracking foundation.
  // - device_event gains screen on/off (fallback for phone-off windows) and utility windows
  //   (calls, hotspot), and a unique key so re-syncing the same events is a no-op. SQLite can't
  //   change a CHECK, so the table is rebuilt; it's append-only, so rows are copied, not edited.
  // - Avoid habits can be checked automatically from tracking (source 'auto').
  `
  CREATE TABLE device_event_v7 (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    device TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN (
      'shutdown', 'startup', 'unlock', 'screen_on', 'screen_off',
      'app_fg', 'app_bg', 'window', 'utility_start', 'utility_end'
    )),
    app TEXT,
    title TEXT,
    url TEXT,
    ts INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX device_event_unique ON device_event_v7 (device, kind, ts, COALESCE(app, ''));
  INSERT OR IGNORE INTO device_event_v7 (id, device, kind, app, title, url, ts)
    SELECT id, device, kind, app, title, url, ts FROM device_event;
  DROP TABLE device_event;
  ALTER TABLE device_event_v7 RENAME TO device_event;
  CREATE INDEX device_event_device_ts ON device_event (device, ts);
  CREATE TRIGGER device_event_no_update BEFORE UPDATE ON device_event
    BEGIN SELECT RAISE(ABORT, 'device_event is append-only'); END;
  CREATE TRIGGER device_event_no_delete BEFORE DELETE ON device_event
    BEGIN SELECT RAISE(ABORT, 'device_event is append-only'); END;

  ALTER TABLE habit ADD COLUMN auto_check TEXT CHECK (auto_check IN ('bedtime_off', 'off_until_work'));
  UPDATE habit SET auto_check = 'bedtime_off'
    WHERE type = 'avoid' AND lower(name) LIKE 'phone off by%';
  UPDATE habit SET auto_check = 'off_until_work'
    WHERE type = 'avoid' AND lower(name) LIKE '%until work%';
  `,

  // v8: focus and session sources. Written as a step that checks first, because an early
  // draft of v7 reached some dev databases without these columns and others with them.
  async (db) => {
    // Focus = work. Minutes from focus sessions decide whether First chill was earned.
    if (!(await hasColumn(db, 'habit', 'is_focus'))) {
      await db.execAsync(`
        ALTER TABLE habit ADD COLUMN is_focus INTEGER NOT NULL DEFAULT 0;
        UPDATE habit SET is_focus = 1 WHERE type = 'timed' AND lower(name) = 'focus';
      `);
    }
    // Where a session came from: the live timer, a retro "worked before phone-on" log, or
    // "Log a past session". The weekly review counts them separately.
    if (!(await hasColumn(db, 'session', 'source'))) {
      await db.execAsync(`
        ALTER TABLE session ADD COLUMN source TEXT NOT NULL DEFAULT 'timer'
          CHECK (source IN ('timer', 'retro', 'past'));
      `);
    }
  },

  // v9: mock tracking used to write into the real database. It now runs on a scratch copy,
  // so clear what it left here: its events, its auto-marks (no real tracking has written any
  // yet, so every 'auto' log is from the mock) and its sync times. The append-only triggers
  // are lifted for this one cleanup and put straight back.
  `
  DROP TRIGGER device_event_no_delete;
  DELETE FROM device_event WHERE device LIKE 'mock:%';
  CREATE TRIGGER device_event_no_delete BEFORE DELETE ON device_event
    BEGIN SELECT RAISE(ABORT, 'device_event is append-only'); END;

  INSERT INTO allow_log_delete (habit_id)
    SELECT DISTINCT habit_id FROM habit_log WHERE source = 'auto';
  DELETE FROM habit_log WHERE reverts_id IN (SELECT id FROM habit_log WHERE source = 'auto');
  DELETE FROM habit_log WHERE source = 'auto';
  DELETE FROM allow_log_delete;

  DELETE FROM settings WHERE key IN ('mockScenario', 'trackingLastSync');
  `,

  // v10: app labels and icons from the phone, cached so App tags doesn't ask Android for them
  // every time. Apps without a launcher entry are cached too (launchable = 0), so they're
  // skipped instead of looked up again.
  `
  CREATE TABLE app_info (
    package TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    icon TEXT,
    launchable INTEGER NOT NULL,
    fetched_at INTEGER NOT NULL
  );
  `,

  // v11: "no focus logged: earned after 13:00" became "earned 2h after waking". Carry a
  // changed value over as minutes after the wake target (13:00 − 11:00 = 120).
  async (db) => {
    const rows = await db.getAllAsync<{ key: string; value: string }>(
      "SELECT key, value FROM settings WHERE key IN ('earnedAfterTime', 'wakeTarget')",
    );
    const value = (key: string) => {
      const row = rows.find((r) => r.key === key);
      return row ? (JSON.parse(row.value) as string) : null;
    };
    const earnedAfter = value('earnedAfterTime');
    if (earnedAfter === null) return;
    const minutes = (time: string) => {
      const [h, m] = time.split(':').map(Number);
      return h * 60 + m;
    };
    const afterWake =
      (minutes(earnedAfter) - minutes(value('wakeTarget') ?? '11:00') + 1440) % 1440;
    await db.execAsync(`
      INSERT OR REPLACE INTO settings (key, value) VALUES ('earnedAfterWakeMin', '${afterWake || 120}');
      DELETE FROM settings WHERE key = 'earnedAfterTime';
    `);
  },

  // v12: focus needs evidence. Idle time inside a work block is Unconfirmed (derived, never
  // stored) until answered here; a day can be marked sick, leave or rest. Both are append-only:
  // undo appends a row that reverses an earlier one, like habit_log.
  `
  CREATE TABLE focus_confirmation (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    day TEXT NOT NULL, -- logical day from dayOf()
    window_start INTEGER NOT NULL,
    window_end INTEGER NOT NULL,
    decision TEXT NOT NULL CHECK (decision IN ('focus', 'partial', 'not')),
    minutes INTEGER, -- partial only
    created_at INTEGER NOT NULL,
    reverses_id INTEGER UNIQUE REFERENCES focus_confirmation(id)
  );
  CREATE INDEX focus_confirmation_day ON focus_confirmation (day);

  CREATE TABLE day_mark (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    day TEXT NOT NULL,
    type TEXT NOT NULL CHECK (type IN ('normal', 'sick', 'leave', 'rest')),
    created_at INTEGER NOT NULL,
    reverses_id INTEGER UNIQUE REFERENCES day_mark(id)
  );
  CREATE INDEX day_mark_day ON day_mark (day);

  CREATE TRIGGER focus_confirmation_no_update BEFORE UPDATE ON focus_confirmation
    BEGIN SELECT RAISE(ABORT, 'focus_confirmation is append-only'); END;
  CREATE TRIGGER focus_confirmation_no_delete BEFORE DELETE ON focus_confirmation
    BEGIN SELECT RAISE(ABORT, 'focus_confirmation is append-only'); END;
  CREATE TRIGGER day_mark_no_update BEFORE UPDATE ON day_mark
    BEGIN SELECT RAISE(ABORT, 'day_mark is append-only'); END;
  CREATE TRIGGER day_mark_no_delete BEFORE DELETE ON day_mark
    BEGIN SELECT RAISE(ABORT, 'day_mark is append-only'); END;

  INSERT OR IGNORE INTO settings (key, value) VALUES
    ('priceLabsBlock', '{"start":"12:00","end":"18:00"}'),
    ('unconfirmedMinMin', '30'),
    ('suggestRestAfter', '"15:00"'),
    ('suggestRestIdleMin', '240'),
    ('restSuggestDismissedDay', 'null');
  `,

  // v13 (phase 5A): Junk is the only thing judged.
  // - "Phone off until work is done" becomes "No Junk until work is done": same habit, same
  //   history, auto_check renamed. SQLite can't change a CHECK, so habit is rebuilt (same rows,
  //   same ids) with foreign keys off around it.
  // - app_rule.is_browser: a browser is Junk only after junkGraceMin continuous minutes.
  // - junk_override: "Not Junk" for one session (append-only, undo = reversal).
  // - phone_on_check: the check after a Slip (reason, what was done), append-only.
  rebuilding(async (db) => {
    await db.execAsync(`
      CREATE TABLE habit_v13 (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        type TEXT NOT NULL CHECK (type IN ('check', 'timed', 'count', 'avoid')),
        category TEXT NOT NULL CHECK (category IN ('growth', 'maintenance')),
        pillar TEXT,
        routine_id INTEGER REFERENCES routine(id),
        sort_order INTEGER NOT NULL DEFAULT 0,
        schedule_kind TEXT NOT NULL CHECK (schedule_kind IN ('days', 'weekly')),
        schedule_days INTEGER NOT NULL DEFAULT 127,
        times_per_week INTEGER,
        quota INTEGER,
        when_then TEXT,
        archived INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        unit TEXT,
        check_at TEXT,
        auto_check TEXT CHECK (auto_check IN ('bedtime_off', 'no_junk_until_work')),
        is_focus INTEGER NOT NULL DEFAULT 0
      );
      INSERT INTO habit_v13 (id, name, type, category, pillar, routine_id, sort_order,
          schedule_kind, schedule_days, times_per_week, quota, when_then, archived, created_at,
          unit, check_at, auto_check, is_focus)
        SELECT id,
          CASE WHEN auto_check = 'off_until_work' THEN 'No Junk until work is done' ELSE name END,
          type, category, pillar, routine_id, sort_order, schedule_kind, schedule_days,
          times_per_week, quota, when_then, archived, created_at, unit, check_at,
          CASE WHEN auto_check = 'off_until_work' THEN 'no_junk_until_work' ELSE auto_check END,
          is_focus
        FROM habit;
      DROP TABLE habit;
      ALTER TABLE habit_v13 RENAME TO habit;

      ALTER TABLE app_rule ADD COLUMN is_browser INTEGER NOT NULL DEFAULT 0;
      UPDATE app_rule SET is_browser = 1
        WHERE app_or_domain IN (${V13_BROWSERS.map((b) => `'${b}'`).join(', ')});

      CREATE TABLE junk_override (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        day TEXT NOT NULL,
        session_start INTEGER NOT NULL,
        app TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        reverses_id INTEGER UNIQUE REFERENCES junk_override(id)
      );
      CREATE INDEX junk_override_day ON junk_override (day);

      CREATE TABLE phone_on_check (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        day TEXT NOT NULL,
        ts INTEGER NOT NULL,
        app TEXT NOT NULL,
        reason TEXT CHECK (reason IN ('groggy', 'habit', 'bored', 'real')),
        action TEXT NOT NULL CHECK (action IN ('session', 'not_junk', 'continue')),
        focus_before_min INTEGER NOT NULL,
        quotas_done INTEGER NOT NULL
      );
      CREATE INDEX phone_on_check_day ON phone_on_check (day);

      CREATE TRIGGER junk_override_no_update BEFORE UPDATE ON junk_override
        BEGIN SELECT RAISE(ABORT, 'junk_override is append-only'); END;
      CREATE TRIGGER junk_override_no_delete BEFORE DELETE ON junk_override
        BEGIN SELECT RAISE(ABORT, 'junk_override is append-only'); END;
      CREATE TRIGGER phone_on_check_no_update BEFORE UPDATE ON phone_on_check
        BEGIN SELECT RAISE(ABORT, 'phone_on_check is append-only'); END;
      CREATE TRIGGER phone_on_check_no_delete BEFORE DELETE ON phone_on_check
        BEGIN SELECT RAISE(ABORT, 'phone_on_check is append-only'); END;

      INSERT OR IGNORE INTO settings (key, value) VALUES
        ('firstJunkPollSec', '10'),
        ('junkGraceMin', '3'),
        ('phoneOnCheckEnabled', 'true'),
        ('phoneOnReplacements',
          '{"groggy":"wake_routine","habit":"walk","bored":"session","real":"not_junk"}');
    `);
  }),

  // v14 (phase 5B–5D): the journal. Typed entries only (Rules, Learnings, Data drops, Problems,
  // Purpose); automatic data drops are derived by query and never stored here. Append-only:
  // an edit is a new row revising the entry (revises_id = the entry's first row), a delete is a
  // row reversing it (reverses_id). meta holds what a Problem from recovery or a Rule from the
  // weekly review carries (JSON).
  `
  CREATE TABLE journal_entry (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    type TEXT NOT NULL CHECK (type IN ('rule', 'learning', 'data_drop', 'problem', 'purpose')),
    text TEXT NOT NULL,
    source TEXT NOT NULL CHECK (source IN ('typed', 'recovery', 'review')),
    day TEXT NOT NULL,
    ts INTEGER NOT NULL,
    meta TEXT,
    suggested_by_llm INTEGER NOT NULL DEFAULT 0,
    revises_id INTEGER REFERENCES journal_entry(id),
    reverses_id INTEGER UNIQUE REFERENCES journal_entry(id)
  );
  CREATE INDEX journal_entry_ts ON journal_entry (ts);
  CREATE TRIGGER journal_entry_no_update BEFORE UPDATE ON journal_entry
    BEGIN SELECT RAISE(ABORT, 'journal_entry is append-only'); END;
  CREATE TRIGGER journal_entry_no_delete BEFORE DELETE ON journal_entry
    BEGIN SELECT RAISE(ABORT, 'journal_entry is append-only'); END;

  INSERT OR IGNORE INTO settings (key, value) VALUES
    ('recoveryScript', '""'),
    ('reviewChoices', '{}');
  `,

  // v15 (phase 5D): quota changes, append-only, so a new quota doesn't re-judge past days.
  // The quota on a day is the latest-written change already in force by then (from_day <= day),
  // else habit.quota (the quota it was created with). The weekly review schedules one for next
  // week; editing a habit writes one from today. No foreign key: a permanently deleted habit's
  // id is never reused (AUTOINCREMENT), so its rows are simply never read.
  `
  CREATE TABLE habit_quota_change (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    habit_id INTEGER NOT NULL,
    from_day TEXT NOT NULL,
    quota INTEGER,
    ts INTEGER NOT NULL
  );
  CREATE INDEX habit_quota_change_habit ON habit_quota_change (habit_id, from_day);
  CREATE TRIGGER habit_quota_change_no_update BEFORE UPDATE ON habit_quota_change
    BEGIN SELECT RAISE(ABORT, 'habit_quota_change is append-only'); END;
  CREATE TRIGGER habit_quota_change_no_delete BEFORE DELETE ON habit_quota_change
    BEGIN SELECT RAISE(ABORT, 'habit_quota_change is append-only'); END;
  `,

  // v16: Unconfirmed windows from 20 minutes idle (was 30), asked once each has ended. A value
  // someone changed from the old default is kept.
  `
  UPDATE settings SET value = '20' WHERE key = 'unconfirmedMinMin' AND value = '30';
  `,

  // v17: Unconfirmed windows are asked from today on (unconfirmedFromDay): the usage history
  // imported at setup, or days before this version, don't come back as questions. A new install
  // gets its install day.
  async (db) => {
    const rows = await db.getAllAsync<{ key: string; value: string }>(
      "SELECT key, value FROM settings WHERE key IN ('timeZone', 'dayBoundaryHour')",
    );
    const read = (key: string) => rows.find((r) => r.key === key)?.value;
    const timeZone = read('timeZone') ? JSON.parse(read('timeZone')!) : deviceTimeZone();
    const boundaryHour = read('dayBoundaryHour') ? JSON.parse(read('dayBoundaryHour')!) : 4;
    const today = dayOf(Date.now(), { timeZone, boundaryHour });
    await db.execAsync(
      `INSERT OR IGNORE INTO settings (key, value) VALUES ('unconfirmedFromDay', '"${today}"');`,
    );
  },

  // v18: day types are sick and off. Leave and rest meant the same thing, a day without work,
  // and become off: work isn't judged, the other habits still count. SQLite can't change a
  // CHECK, so day_mark is rebuilt (same rows, same ids; it points at itself for undo).
  rebuilding(async (db) => {
    await db.execAsync(`
      CREATE TABLE day_mark_v18 (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        day TEXT NOT NULL,
        type TEXT NOT NULL CHECK (type IN ('normal', 'sick', 'off')),
        created_at INTEGER NOT NULL,
        -- Names the final table: a rename doesn't rewrite a table's reference to itself.
        reverses_id INTEGER UNIQUE REFERENCES day_mark(id)
      );
      INSERT INTO day_mark_v18 (id, day, type, created_at, reverses_id)
        SELECT id, day, CASE WHEN type IN ('leave', 'rest') THEN 'off' ELSE type END,
          created_at, reverses_id
        FROM day_mark;
      DROP TABLE day_mark;
      ALTER TABLE day_mark_v18 RENAME TO day_mark;
      CREATE INDEX day_mark_day ON day_mark (day);
      CREATE TRIGGER day_mark_no_update BEFORE UPDATE ON day_mark
        BEGIN SELECT RAISE(ABORT, 'day_mark is append-only'); END;
      CREATE TRIGGER day_mark_no_delete BEFORE DELETE ON day_mark
        BEGIN SELECT RAISE(ABORT, 'day_mark is append-only'); END;
    `);
  }),

  // v19: reasons on a First Junk Slip (WORK, GROGGY, BORED), picked from chips on Today. They
  // replace the phone-on check, whose table stays as history. Append-only: the latest row for a
  // day wins, until the day ends; a null reason clears an answer. WORK makes the day Earned.
  `
  CREATE TABLE first_junk_reason (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    day TEXT NOT NULL,
    reason TEXT CHECK (reason IN ('work', 'groggy', 'bored')),
    junk_at INTEGER NOT NULL,
    app TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX first_junk_reason_day ON first_junk_reason (day);
  CREATE TRIGGER first_junk_reason_no_update BEFORE UPDATE ON first_junk_reason
    BEGIN SELECT RAISE(ABORT, 'first_junk_reason is append-only'); END;
  CREATE TRIGGER first_junk_reason_no_delete BEFORE DELETE ON first_junk_reason
    BEGIN SELECT RAISE(ABORT, 'first_junk_reason is append-only'); END;
  `,

  // v20: sync with the Mac. Triggers log every change to the synced tables in sync_change; sync
  // sends the rows behind them and keeps the newest per row (src/sync/). Existing rows are
  // backfilled at time 0, so the first sync sends everything and any later edit wins.
  syncMigrationSql(),

  // v21: the Mac's events can be deleted on the Mac (history someone wants gone) and that
  // delete reaches the phone. Sync may delete a Mac event while it applies changes; nothing else
  // can, and the phone's own events stay append-only.
  `
  DROP TRIGGER device_event_no_delete;
  CREATE TRIGGER device_event_no_delete BEFORE DELETE ON device_event
    WHEN (SELECT applying FROM sync_flag) = 0 OR OLD.device NOT IN ('mac', 'mac-media')
    BEGIN SELECT RAISE(ABORT, 'device_event is append-only'); END;
  `,

  // v22: PageOS, the reading app, shares its library (books, bookmarks, highlights, sessions)
  // through sync, and its pages are added to the reading habit (src/sync/reading.ts).
  readingMigrationSql(),
];

async function hasColumn(db: MigrationDb, table: string, column: string) {
  const columns = await db.getAllAsync<{ name: string }>(`PRAGMA table_info(${table})`);
  return columns.some((c) => c.name === column);
}
