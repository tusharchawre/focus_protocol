// Versioned migrations. Append new entries; never edit a shipped one.
// Index + 1 is the schema version stored in PRAGMA user_version.

export const migrations: string[] = [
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
];
