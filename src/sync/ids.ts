// Row ids across the two devices. The phone numbers its rows 1, 2, 3…; the Mac numbers its own
// from MAC_FIRST_ID up. On the phone, a Mac row is kept under a negative id (MAC_FIRST_ID + 5 is
// -5): SQLite's AUTOINCREMENT gives the next row "largest id in the table + 1", so a huge Mac id
// in a phone table would push the phone's new rows into the Mac's range. Only the phone
// translates, at the sync boundary; the Mac stores every id as it is.
import type { Change } from './changes';
import { MAC_FIRST_ID } from './tables';

/** The columns holding row ids (keys and references to synced rows), per table. */
const ID_COLUMNS: Record<string, string[]> = {
  routine: ['id'],
  habit: ['id', 'routine_id'],
  activity_tag: ['id', 'habit_id'],
  allow_log_delete: ['habit_id'],
  habit_quota_change: ['id', 'habit_id'],
  habit_log: ['id', 'habit_id', 'reverts_id'],
  session: ['id', 'habit_id', 'tag_id'],
  device_event: ['id'],
  focus_confirmation: ['id', 'reverses_id'],
  junk_override: ['id', 'reverses_id'],
  phone_on_check: ['id'],
  journal_entry: ['id', 'revises_id', 'reverses_id'],
  day_mark: ['id', 'reverses_id'],
  first_junk_reason: ['id'],
  reading_session: ['habit_log_id'],
};

/** The key of each table whose key is an id (the rest are matched by text: settings, apps). */
const ID_KEYED = new Set(
  Object.entries(ID_COLUMNS)
    .filter(([table]) => table !== 'allow_log_delete' && table !== 'reading_session')
    .map(([table]) => table),
);

const toPhoneId = (id: number) => (id >= MAC_FIRST_ID ? MAC_FIRST_ID - id : id);
const toMacId = (id: number) => (id < 0 ? MAC_FIRST_ID - id : id);

function translate(change: Change, map: (id: number) => number): Change {
  const columns = ID_COLUMNS[change.tbl];
  if (!columns) return change;
  const keyIsId = ID_KEYED.has(change.tbl) || change.tbl === 'allow_log_delete';
  const rid = keyIsId ? String(map(Number(change.rid))) : change.rid;
  if (!change.row) return { ...change, rid };
  const row = { ...change.row };
  for (const c of columns) {
    if (typeof row[c] === 'number') row[c] = map(row[c] as number);
  }
  return { ...change, rid, row };
}

/** A change made on the Mac, as the phone stores it. */
export const forPhone = (change: Change) => translate(change, toPhoneId);

/** A change made on the phone (Mac rows under negative ids), as the Mac stores it. */
export const forMac = (change: Change) => translate(change, toMacId);
