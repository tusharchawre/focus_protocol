import type { SQLiteDatabase } from 'expo-sqlite';

import type { PhoneOnReason } from '@/settings/model';
import type { JunkOverride } from '@/tracking/derive';
import type { Day } from '@/time';

import { notifyDbChanged } from '../events';

// "Not Junk" for one session (junk_override) and the phone-on check (phone_on_check). Both
// append-only: an override is undone by a row reversing it; checks are never changed.

type OverrideRow = {
  id: number;
  day: Day;
  session_start: number;
  app: string;
  created_at: number;
  reverses_id: number | null;
};

export type OverrideMark = JunkOverride & { id: number; day: Day };

/** Overrides that still stand (not undone) for days in [from, to]. */
export async function loadJunkOverrides(
  db: SQLiteDatabase,
  from: Day,
  to: Day,
): Promise<OverrideMark[]> {
  const rows = await db.getAllAsync<OverrideRow>(
    'SELECT * FROM junk_override WHERE day BETWEEN ? AND ? ORDER BY id',
    from,
    to,
  );
  const reversed = new Set(rows.map((r) => r.reverses_id).filter((id) => id !== null));
  return rows
    .filter((r) => r.reverses_id === null && !reversed.has(r.id))
    .map((r) => ({ id: r.id, day: r.day, app: r.app, start: r.session_start }));
}

/** Marks the session of `app` that started at `sessionStart` as Not Junk. Returns its id. */
export async function markNotJunk(
  db: SQLiteDatabase,
  {
    day,
    app,
    sessionStart,
    now = Date.now(),
  }: {
    day: Day;
    app: string;
    sessionStart: number;
    now?: number;
  },
) {
  const result = await db.runAsync(
    'INSERT INTO junk_override (day, session_start, app, created_at) VALUES (?, ?, ?, ?)',
    day,
    sessionStart,
    app,
    now,
  );
  notifyDbChanged('tracking');
  notifyDbChanged('history');
  return result.lastInsertRowId;
}

/** Undoes a Not Junk by appending its reversal; the session is Junk again. */
export async function undoNotJunk(db: SQLiteDatabase, id: number, now = Date.now()) {
  await db.runAsync(
    `INSERT OR IGNORE INTO junk_override (day, session_start, app, created_at, reverses_id)
     SELECT day, session_start, app, ?, id FROM junk_override WHERE id = ? AND reverses_id IS NULL`,
    now,
    id,
  );
  notifyDbChanged('tracking');
  notifyDbChanged('history');
}

export type CheckAction = 'session' | 'not_junk' | 'continue';

export type PhoneOnCheck = {
  id: number;
  day: Day;
  ts: number;
  app: string;
  reason: PhoneOnReason | null;
  action: CheckAction;
  focusBeforeMin: number;
  quotasDone: number;
};

type CheckRow = {
  id: number;
  day: Day;
  ts: number;
  app: string;
  reason: PhoneOnReason | null;
  action: CheckAction;
  focus_before_min: number;
  quotas_done: number;
};

/** Saves one phone-on check: why (or null, skipped) and what was done. */
export async function recordPhoneOnCheck(
  db: SQLiteDatabase,
  { ts = Date.now(), ...check }: Omit<PhoneOnCheck, 'id' | 'ts'> & { ts?: number },
) {
  const result = await db.runAsync(
    `INSERT INTO phone_on_check (day, ts, app, reason, action, focus_before_min, quotas_done)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    check.day,
    ts,
    check.app,
    check.reason,
    check.action,
    check.focusBeforeMin,
    check.quotasDone,
  );
  notifyDbChanged('checks');
  return result.lastInsertRowId;
}

/** Checks for days in [from, to], oldest first (reasons are journal data later). */
export async function loadPhoneOnChecks(
  db: SQLiteDatabase,
  from: Day,
  to: Day,
): Promise<PhoneOnCheck[]> {
  const rows = await db.getAllAsync<CheckRow>(
    'SELECT * FROM phone_on_check WHERE day BETWEEN ? AND ? ORDER BY ts',
    from,
    to,
  );
  return rows.map((r) => ({
    id: r.id,
    day: r.day,
    ts: r.ts,
    app: r.app,
    reason: r.reason,
    action: r.action,
    focusBeforeMin: r.focus_before_min,
    quotasDone: r.quotas_done,
  }));
}
