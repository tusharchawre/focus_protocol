import type { SQLiteDatabase } from 'expo-sqlite';

import type { AutoCheck } from '@/habits/model';
import { pausedOn } from '@/habits/progress';
import type { EntryRow, EntryType } from '@/journal/model';
import type { Day } from '@/time';
import { dayTypeOf } from '@/tracking/focus';

import { loadDayMarks } from './answers';

import { notifyDbChanged } from '../events';

// journal_entry is append-only: add writes a row, an edit writes a row revising the entry's
// first row, a delete writes a row reversing it. Nothing is updated or deleted.

type Row = {
  id: number;
  type: EntryType;
  text: string;
  source: EntryRow['source'];
  day: Day;
  ts: number;
  meta: string | null;
  revises_id: number | null;
  reverses_id: number | null;
};

const toEntry = (r: Row): EntryRow => ({
  id: r.id,
  type: r.type,
  text: r.text,
  source: r.source,
  day: r.day,
  ts: r.ts,
  meta: r.meta,
  revisesId: r.revises_id,
  reversesId: r.reverses_id,
});

/** Every row (revisions and reversals too); standingEntries() works out what stands. */
export async function loadJournalRows(db: SQLiteDatabase): Promise<EntryRow[]> {
  const rows = await db.getAllAsync<Row>('SELECT * FROM journal_entry ORDER BY id');
  return rows.map(toEntry);
}

export async function addEntry(
  db: SQLiteDatabase,
  {
    type,
    text,
    day,
    source = 'typed',
    meta = null,
    ts = Date.now(),
  }: {
    type: EntryType;
    text: string;
    day: Day;
    source?: EntryRow['source'];
    meta?: unknown;
    ts?: number;
  },
) {
  const result = await db.runAsync(
    'INSERT INTO journal_entry (type, text, source, day, ts, meta) VALUES (?, ?, ?, ?, ?, ?)',
    type,
    text.trim(),
    source,
    day,
    ts,
    meta === null ? null : JSON.stringify(meta),
  );
  notifyDbChanged('journal');
  return result.lastInsertRowId;
}

/**
 * An edit: a new row for the entry whose first row is `rootId` (a revision's id works too: it
 * resolves to the same entry); the latest one shows.
 */
export async function reviseEntry(
  db: SQLiteDatabase,
  rootId: number,
  { type, text, ts = Date.now() }: { type: EntryType; text: string; ts?: number },
) {
  await db.runAsync(
    `INSERT INTO journal_entry (type, text, source, day, ts, meta, revises_id)
     SELECT ?, ?, source, day, ?, meta, COALESCE(revises_id, id) FROM journal_entry
     WHERE id = ? AND reverses_id IS NULL`,
    type,
    text.trim(),
    ts,
    rootId,
  );
  notifyDbChanged('journal');
}

/** A delete: a row reversing the entry (by any of its row ids). Deleting twice changes nothing. */
export async function deleteEntry(db: SQLiteDatabase, rootId: number, ts = Date.now()) {
  await db.runAsync(
    `INSERT OR IGNORE INTO journal_entry (type, text, source, day, ts, reverses_id)
     SELECT type, text, source, day, ?, COALESCE(revises_id, id) FROM journal_entry
     WHERE id = ? AND reverses_id IS NULL`,
    ts,
    rootId,
  );
  notifyDbChanged('journal');
}

/** Finished sessions with a note or a rating: data drops, derived (never copied). */
export type SessionDrop = {
  id: number;
  name: string;
  start: number;
  end: number;
  minutes: number;
  energy: number | null;
  note: string | null;
  goal: string | null;
  goalResult: 'done' | 'partly' | 'not_yet' | null;
};

export async function loadSessionDrops(db: SQLiteDatabase): Promise<SessionDrop[]> {
  const rows = await db.getAllAsync<{
    id: number;
    name: string;
    start: number;
    end: number;
    paused_ms: number;
    energy: number | null;
    note: string | null;
    goal: string | null;
    goal_result: SessionDrop['goalResult'];
  }>(
    `SELECT s.id, h.name, s.start, s."end", s.paused_ms, s.energy, s.note, s.goal, s.goal_result
     FROM session s JOIN habit h ON h.id = s.habit_id
     WHERE s."end" IS NOT NULL AND (s.note IS NOT NULL OR s.energy IS NOT NULL)
     ORDER BY s."end"`,
  );
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    start: r.start,
    end: r.end,
    minutes: Math.round(Math.max(0, r.end - r.start - r.paused_ms) / 60_000),
    energy: r.energy,
    note: r.note,
    goal: r.goal,
    goalResult: r.goal_result,
  }));
}

/** A protocol missed on a day, not repaired yet. */
export type UnrepairedMiss = { habitId: number; name: string; autoCheck: string | null };

/**
 * Protocols marked missed on `day` (auto or by hand) with no recovery Problem saved for them,
 * for the Today row the day after. None that the day paused (all on a sick day, the work ones on
 * a day off): those aren't judged.
 */
export async function loadUnrepairedMisses(
  db: SQLiteDatabase,
  day: Day,
): Promise<UnrepairedMiss[]> {
  const [rows, marks] = await Promise.all([
    db.getAllAsync<{ id: number; name: string; auto_check: AutoCheck | null; is_focus: number }>(
      `SELECT h.id, h.name, h.auto_check, h.is_focus FROM habit h
        JOIN habit_log l ON l.habit_id = h.id AND l.day = ?
        WHERE h.type = 'avoid' AND h.archived = 0
          AND NOT EXISTS (
            SELECT 1 FROM journal_entry j
            WHERE j.source = 'recovery'
              AND json_extract(j.meta, '$.habitId') = h.id
              AND json_extract(j.meta, '$.missedDay') = ?)
        GROUP BY h.id HAVING SUM(l.value) < 0
        ORDER BY h.sort_order, h.id`,
      day,
      day,
    ),
    loadDayMarks(db, day, day),
  ]);
  const type = dayTypeOf(marks, day);
  return rows
    .filter((r) => !pausedOn(type, { isFocus: r.is_focus === 1, autoCheck: r.auto_check }))
    .map((r) => ({ habitId: r.id, name: r.name, autoCheck: r.auto_check }));
}
