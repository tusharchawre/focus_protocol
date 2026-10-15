import type { SQLiteDatabase } from 'expo-sqlite';

import type { Day } from '@/time';

import { notifyDbChanged } from '../events';
import { serial } from '../serial';
import { logHabit } from './logs';

export type GoalResult = 'done' | 'partly' | 'not_yet';

/** The live timer, a retro "worked before phone-on" log, or "Log a past session". */
export type SessionSource = 'timer' | 'retro' | 'past';

export type Session = {
  id: number;
  habitId: number;
  tagId: number | null;
  goal: string | null;
  start: number;
  end: number | null;
  pausedMs: number;
  pausedAt: number | null;
  energy: number | null;
  note: string | null;
  goalResult: GoalResult | null;
  source: SessionSource;
};

type SessionRow = {
  id: number;
  habit_id: number;
  tag_id: number | null;
  goal: string | null;
  start: number;
  end: number | null;
  paused_ms: number;
  paused_at: number | null;
  energy: number | null;
  note: string | null;
  goal_result: GoalResult | null;
  source: SessionSource;
};

function toSession(row: SessionRow): Session {
  return {
    id: row.id,
    habitId: row.habit_id,
    tagId: row.tag_id,
    goal: row.goal,
    start: row.start,
    end: row.end,
    pausedMs: row.paused_ms,
    pausedAt: row.paused_at,
    energy: row.energy,
    note: row.note,
    goalResult: row.goal_result,
    source: row.source,
  };
}

/** Milliseconds actually worked: wall time minus pauses (including a pause still running). */
export function activeMs(session: Session, now: number) {
  const until = session.end ?? now;
  const pausing = session.pausedAt !== null ? until - session.pausedAt : 0;
  return Math.max(0, until - session.start - session.pausedMs - pausing);
}

/** The session that hasn't been ended yet, if any. There is at most one. */
export async function getOpenSession(db: SQLiteDatabase) {
  const row = await db.getFirstAsync<SessionRow>(
    'SELECT * FROM session WHERE "end" IS NULL ORDER BY start DESC LIMIT 1',
  );
  return row ? toSession(row) : null;
}

/** Starts a session, unless one is already open (then that one's id is returned). */
export function startSession(db: SQLiteDatabase, habitId: number, now = Date.now()) {
  return serial(async () => {
    const open = await getOpenSession(db);
    if (open) return open.id;
    const result = await db.runAsync(
      'INSERT INTO session (habit_id, start) VALUES (?, ?)',
      habitId,
      now,
    );
    notifyDbChanged('sessions');
    return result.lastInsertRowId;
  });
}

/** Switching activity mid-session clears the tag, which belongs to the old activity. */
export async function setSessionActivity(db: SQLiteDatabase, id: number, habitId: number) {
  await db.runAsync('UPDATE session SET habit_id = ?, tag_id = NULL WHERE id = ?', habitId, id);
  notifyDbChanged('sessions');
}

export async function setSessionTag(db: SQLiteDatabase, id: number, tagId: number | null) {
  await db.runAsync('UPDATE session SET tag_id = ? WHERE id = ?', tagId, id);
  notifyDbChanged('sessions');
}

export async function setSessionGoal(db: SQLiteDatabase, id: number, goal: string) {
  await db.runAsync('UPDATE session SET goal = ? WHERE id = ?', goal.trim() || null, id);
  notifyDbChanged('sessions');
}

export async function pauseSession(db: SQLiteDatabase, id: number, now = Date.now()) {
  await db.runAsync('UPDATE session SET paused_at = ? WHERE id = ? AND paused_at IS NULL', now, id);
  notifyDbChanged('sessions');
}

export async function resumeSession(db: SQLiteDatabase, id: number, now = Date.now()) {
  await db.runAsync(
    'UPDATE session SET paused_ms = paused_ms + (? - paused_at), paused_at = NULL WHERE id = ? AND paused_at IS NOT NULL',
    now,
    id,
  );
  notifyDbChanged('sessions');
}

/**
 * Ends the session with its rating, then logs the worked minutes to the habit
 * (source 'session') on `day`, the logical day the session started.
 */
export async function endSession(
  db: SQLiteDatabase,
  session: Session,
  day: Day,
  {
    energy,
    note,
    goalResult = null,
    now = Date.now(),
  }: { energy: number | null; note: string; goalResult?: GoalResult | null; now?: number },
) {
  const minutes = Math.round(activeMs(session, now) / 60_000);
  let ended = false;
  await db.withExclusiveTransactionAsync(async (tx) => {
    const pausedMs = session.pausedMs + (session.pausedAt !== null ? now - session.pausedAt : 0);
    // Only an open session ends; a second call (double tap) changes nothing and logs nothing.
    const result = await tx.runAsync(
      'UPDATE session SET "end" = ?, paused_ms = ?, paused_at = NULL, energy = ?, note = ?, goal_result = ? WHERE id = ? AND "end" IS NULL',
      now,
      pausedMs,
      energy,
      note.trim() || null,
      goalResult,
      session.id,
    );
    ended = result.changes > 0;
    if (ended && minutes > 0) {
      await logHabit(tx, session.habitId, day, { value: minutes, source: 'session', ts: now });
    }
  });
  notifyDbChanged('sessions');
  return minutes;
}

/** Throws the open session away without logging anything. */
export async function discardSession(db: SQLiteDatabase, id: number) {
  await db.runAsync('DELETE FROM session WHERE id = ? AND "end" IS NULL', id);
  notifyDbChanged('sessions');
}

/**
 * For a forgotten timer: records a finished session of `minutes` starting at `start`, and logs
 * the minutes to the habit on `day` (the logical day of `start`).
 */
export async function logPastSession(
  db: SQLiteDatabase,
  {
    habitId,
    tagId,
    note,
    minutes,
    day,
    start,
  }: {
    habitId: number;
    tagId: number | null;
    note: string;
    minutes: number;
    day: Day;
    start: number;
  },
) {
  const end = start + minutes * 60_000;
  await db.withExclusiveTransactionAsync(async (tx) => {
    await tx.runAsync(
      `INSERT INTO session (habit_id, tag_id, start, "end", note, source)
       VALUES (?, ?, ?, ?, ?, 'past')`,
      habitId,
      tagId,
      start,
      end,
      note.trim() || null,
    );
    await logHabit(tx, habitId, day, { value: minutes, source: 'session', ts: end });
  });
  notifyDbChanged('sessions');
}

/** Where focus minutes come from: a session, or an Unconfirmed window answered "Focus". */
export type FocusSource = SessionSource | 'confirmed';

/** Focus for the tracking day: when it was worked and where it came from. */
export type FocusSession = { start: number; end: number; minutes: number; source: FocusSource };

/**
 * Focus sessions (habits marked as work) overlapping [from, to). Minutes are worked time,
 * without pauses, and the interval is that worked time placed from the start: a timer left
 * paused for the afternoon is its few worked minutes, not the whole afternoon. (Where in the
 * session the pauses fell isn't stored.) A running one is worked up to `now`.
 */
export async function listFocusSessions(
  db: SQLiteDatabase,
  from: number,
  to: number,
  now: number,
): Promise<FocusSession[]> {
  const rows = await db.getAllAsync<SessionRow>(
    `SELECT s.* FROM session s JOIN habit h ON h.id = s.habit_id
     WHERE h.is_focus = 1 AND s.start < ? AND COALESCE(s."end", ?) > ?
     ORDER BY s.start`,
    to,
    now,
    from,
  );
  return rows.map((row) => focusOf(toSession(row), now));
}

/** A session as focus: its worked time, from its start. */
export function focusOf(session: Session, now: number): FocusSession {
  const worked = activeMs(session, now);
  return {
    start: session.start,
    end: session.start + worked,
    minutes: Math.round(worked / 60_000),
    source: session.source,
  };
}

/**
 * "Worked before this?": logs `minutes` of focus ending at `end` (when the phone came on) as a
 * finished session with source 'retro', and adds the minutes to the habit on `day`.
 */
export async function logRetroFocus(
  db: SQLiteDatabase,
  { habitId, minutes, end, day }: { habitId: number; minutes: number; end: number; day: Day },
) {
  await db.withExclusiveTransactionAsync(async (tx) => {
    await tx.runAsync(
      `INSERT INTO session (habit_id, start, "end", source) VALUES (?, ?, ?, 'retro')`,
      habitId,
      end - minutes * 60_000,
      end,
    );
    await logHabit(tx, habitId, day, { value: minutes, source: 'session', ts: end });
  });
  notifyDbChanged('sessions');
}
