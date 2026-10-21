import type { SQLiteDatabase } from 'expo-sqlite';

import type { JunkReason } from '@/tracking/derive';
import type { Day } from '@/time';

import { notifyDbChanged } from '../events';

// Reasons for a First Junk Slip (first_junk_reason), picked from the chips on Today.
// Append-only: a change is a new row, the latest one for a day wins, and a null reason clears
// the answer. Editable until the day ends; later rows are refused here and ignored on read.

export type ReasonMark = {
  id: number;
  day: Day;
  reason: JunkReason | null;
  /** The First Junk it answered, as it stood when picked. */
  junkAt: number;
  app: string;
  createdAt: number;
};

type Row = {
  id: number;
  day: Day;
  reason: JunkReason | null;
  junk_at: number;
  app: string;
  created_at: number;
};

/**
 * Saves the reason picked for `day`'s First Junk (null clears it). Returns false, saving
 * nothing, once the day is over (`dayEnd`): from then an unanswered Slip stays a Slip.
 */
export async function setJunkReason(
  db: SQLiteDatabase,
  {
    day,
    reason,
    junkAt,
    app,
    dayEnd,
    now = Date.now(),
  }: {
    day: Day;
    reason: JunkReason | null;
    junkAt: number;
    app: string;
    dayEnd: number;
    now?: number;
  },
): Promise<boolean> {
  if (now >= dayEnd) return false;
  await db.runAsync(
    'INSERT INTO first_junk_reason (day, reason, junk_at, app, created_at) VALUES (?, ?, ?, ?, ?)',
    day,
    reason,
    junkAt,
    app,
    now,
  );
  notifyDbChanged('reasons');
  return true;
}

/** Every reason row for days in [from, to], oldest first. */
export async function loadJunkReasons(db: SQLiteDatabase, from: Day, to: Day) {
  const rows = await db.getAllAsync<Row>(
    'SELECT * FROM first_junk_reason WHERE day BETWEEN ? AND ? ORDER BY id',
    from,
    to,
  );
  return rows.map(
    (r): ReasonMark => ({
      id: r.id,
      day: r.day,
      reason: r.reason,
      junkAt: r.junk_at,
      app: r.app,
      createdAt: r.created_at,
    }),
  );
}

/** The reason in force for a day: its latest row written before the day ended. */
export function reasonInForce(marks: ReasonMark[], day: Day, dayEnd: number): JunkReason | null {
  let reason: JunkReason | null = null;
  for (const m of marks) if (m.day === day && m.createdAt < dayEnd) reason = m.reason;
  return reason;
}
