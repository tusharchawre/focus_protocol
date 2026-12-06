// PageOS, the reading app, shares its library through Focus Protocol: books, bookmarks,
// highlights and reading sessions ride FP's phone⇄Mac sync in the reading_* tables. Shared by
// the app (the phone's bridge to PageOS) and the Mac's server (PageOS on the Mac), so no '@/'
// imports here.
//
// PageOS sends rows in its own JSON (camelCase, below). Each carries `updatedAt`, the time it
// was changed on the device that changed it; the newer one wins. Deletes are rows with
// `deleted: 1`, so they reach the other device like any edit. Sessions are only ever added.
//
// Pages read in PageOS are *added* to one FP count habit (setting pageosHabitId): one habit_log
// row (source 'auto') per new session, written where the session first reaches FP. Nothing else
// in FP changes; physical books are still logged by hand.
import { type DayConfig, dayOf } from '../time';
import type { SyncDb } from './changes';
import { laterTriggersSql, MAC_FIRST_ID } from './tables';

export type ReadingBook = {
  fileHash: string;
  title?: string;
  author?: string | null;
  addedAt?: number;
  lastOpenedAt?: number | null;
  progress?: number;
  lastLocator?: string | null;
  status?: string;
  language?: string | null;
  updatedAt: number;
  deleted?: number;
};

export type ReadingBookmark = {
  uid: string;
  fileHash?: string | null;
  locator?: string | null;
  chapterTitle?: string | null;
  createdAt?: number | null;
  updatedAt: number;
  deleted?: number;
};

export type ReadingHighlight = {
  uid: string;
  fileHash?: string | null;
  locator?: string | null;
  text?: string | null;
  color?: number | null;
  note?: string | null;
  createdAt?: number | null;
  updatedAt: number;
  deleted?: number;
};

export type ReadingSession = {
  uid: string;
  fileHash: string;
  startedAt: number;
  endedAt: number;
  pagesTurned: number;
  /** Readium positions read going forward, about a paperback page each: the pages FP counts. */
  positionsRead: number;
  updatedAt: number;
};

export type ReadingPayload = {
  books?: ReadingBook[];
  bookmarks?: ReadingBookmark[];
  highlights?: ReadingHighlight[];
  sessions?: ReadingSession[];
};

/** Migration v22: the reading tables and their change-log triggers. */
export function readingMigrationSql(): string {
  return `
  CREATE TABLE reading_book (
    file_hash TEXT PRIMARY KEY,
    title TEXT NOT NULL DEFAULT '',
    author TEXT,
    added_at INTEGER NOT NULL DEFAULT 0,
    last_opened_at INTEGER,
    progress REAL NOT NULL DEFAULT 0,
    last_locator TEXT,
    status TEXT NOT NULL DEFAULT 'UNREAD',
    language TEXT,
    updated_at INTEGER NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE reading_bookmark (
    uid TEXT PRIMARY KEY,
    file_hash TEXT,
    locator TEXT,
    chapter_title TEXT,
    created_at INTEGER,
    updated_at INTEGER NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE reading_highlight (
    uid TEXT PRIMARY KEY,
    file_hash TEXT,
    locator TEXT,
    text TEXT,
    color INTEGER,
    note TEXT,
    created_at INTEGER,
    updated_at INTEGER NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE reading_session (
    uid TEXT PRIMARY KEY,
    file_hash TEXT NOT NULL,
    started_at INTEGER NOT NULL,
    ended_at INTEGER NOT NULL,
    pages_turned INTEGER NOT NULL DEFAULT 0,
    positions_read INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL,
    -- The pages this session added to the reading habit, if any.
    habit_log_id INTEGER
  );
  CREATE INDEX reading_session_ended ON reading_session (ended_at);
  ${laterTriggersSql(22)}
  `;
}

export type ReadingOptions = {
  /**
   * The count habit PageOS pages are added to; null: none. Kept as the Mac numbers it (settings
   * sync as they are), so a habit made on the Mac is MAC_FIRST_ID + n here and -n on the phone.
   */
  habitId: number | null;
  day: DayConfig;
};

/** The reading habit and day settings, read straight from the settings table (values are JSON). */
export async function readingOptions(db: SyncDb): Promise<ReadingOptions> {
  const rows = await db.getAllAsync<{ key: string; value: string }>(
    "SELECT key, value FROM settings WHERE key IN ('pageosHabitId', 'dayBoundaryHour', 'timeZone')",
  );
  const read = (key: string) => {
    const row = rows.find((r) => r.key === key);
    try {
      return row ? (JSON.parse(row.value) as unknown) : undefined;
    } catch {
      return undefined;
    }
  };
  const habitId = read('pageosHabitId');
  const boundaryHour = read('dayBoundaryHour');
  const timeZone = read('timeZone');
  return {
    habitId: typeof habitId === 'number' ? habitId : null,
    day: {
      boundaryHour: typeof boundaryHour === 'number' ? boundaryHour : 4,
      timeZone:
        typeof timeZone === 'string' ? timeZone : Intl.DateTimeFormat().resolvedOptions().timeZone,
    },
  };
}

export type MergeResult = { applied: number; logged: number };

/**
 * Takes PageOS's rows into the reading tables (newer wins) and adds the pages of new sessions to
 * the reading habit. Run it inside one transaction.
 */
export async function mergeFromPageos(
  db: SyncDb,
  payload: ReadingPayload,
  options: ReadingOptions,
): Promise<MergeResult> {
  let applied = 0;
  let logged = 0;
  const newer = async (table: string, key: string, id: string, at: number) => {
    const here = await db.getFirstAsync<{ updated_at: number }>(
      `SELECT updated_at FROM ${table} WHERE ${key} = ?`,
      id,
    );
    return !here || at > here.updated_at;
  };

  for (const b of payload.books ?? []) {
    if (!b.fileHash || !(await newer('reading_book', 'file_hash', b.fileHash, b.updatedAt))) {
      continue;
    }
    if (b.deleted) {
      await db.runAsync(
        `INSERT INTO reading_book (file_hash, updated_at, deleted) VALUES (?, ?, 1)
         ON CONFLICT (file_hash) DO UPDATE SET updated_at = excluded.updated_at, deleted = 1`,
        b.fileHash,
        b.updatedAt,
      );
    } else {
      await db.runAsync(
        `INSERT INTO reading_book (file_hash, title, author, added_at, last_opened_at, progress,
           last_locator, status, language, updated_at, deleted)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
         ON CONFLICT (file_hash) DO UPDATE SET title = excluded.title, author = excluded.author,
           added_at = excluded.added_at, last_opened_at = excluded.last_opened_at,
           progress = excluded.progress, last_locator = excluded.last_locator,
           status = excluded.status, language = excluded.language,
           updated_at = excluded.updated_at, deleted = 0`,
        b.fileHash,
        b.title ?? '',
        b.author ?? null,
        b.addedAt ?? 0,
        b.lastOpenedAt ?? null,
        b.progress ?? 0,
        b.lastLocator ?? null,
        b.status ?? 'UNREAD',
        b.language ?? null,
        b.updatedAt,
      );
    }
    applied++;
  }

  for (const m of payload.bookmarks ?? []) {
    if (!m.uid || !(await newer('reading_bookmark', 'uid', m.uid, m.updatedAt))) continue;
    if (m.deleted) await markDeleted(db, 'reading_bookmark', m);
    else {
      await db.runAsync(
        `INSERT INTO reading_bookmark (uid, file_hash, locator, chapter_title, created_at, updated_at, deleted)
         VALUES (?, ?, ?, ?, ?, ?, 0)
         ON CONFLICT (uid) DO UPDATE SET file_hash = excluded.file_hash, locator = excluded.locator,
           chapter_title = excluded.chapter_title, created_at = excluded.created_at,
           updated_at = excluded.updated_at, deleted = 0`,
        m.uid,
        m.fileHash ?? null,
        m.locator ?? null,
        m.chapterTitle ?? null,
        m.createdAt ?? null,
        m.updatedAt,
      );
    }
    applied++;
  }

  for (const h of payload.highlights ?? []) {
    if (!h.uid || !(await newer('reading_highlight', 'uid', h.uid, h.updatedAt))) continue;
    if (h.deleted) await markDeleted(db, 'reading_highlight', h);
    else {
      await db.runAsync(
        `INSERT INTO reading_highlight (uid, file_hash, locator, text, color, note, created_at, updated_at, deleted)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)
         ON CONFLICT (uid) DO UPDATE SET file_hash = excluded.file_hash, locator = excluded.locator,
           text = excluded.text, color = excluded.color, note = excluded.note,
           created_at = excluded.created_at, updated_at = excluded.updated_at, deleted = 0`,
        h.uid,
        h.fileHash ?? null,
        h.locator ?? null,
        h.text ?? null,
        h.color ?? null,
        h.note ?? null,
        h.createdAt ?? null,
        h.updatedAt,
      );
    }
    applied++;
  }

  const habit =
    options.habitId == null
      ? null
      : await db.getFirstAsync<{ id: number }>(
          'SELECT id FROM habit WHERE id IN (?, ?)',
          options.habitId,
          options.habitId >= MAC_FIRST_ID ? MAC_FIRST_ID - options.habitId : options.habitId,
        );
  for (const s of payload.sessions ?? []) {
    if (!s.uid || !s.fileHash) continue;
    const here = await db.getFirstAsync('SELECT 1 FROM reading_session WHERE uid = ?', s.uid);
    if (here) continue;
    let logId: number | null = null;
    const pages = Math.max(0, Math.round(s.positionsRead ?? 0));
    if (habit && pages > 0) {
      await db.runAsync(
        "INSERT INTO habit_log (habit_id, day, value, source, ts) VALUES (?, ?, ?, 'auto', ?)",
        habit.id,
        dayOf(s.endedAt, options.day),
        pages,
        s.endedAt,
      );
      const row = await db.getFirstAsync<{ id: number }>('SELECT last_insert_rowid() AS id');
      logId = row?.id ?? null;
      logged++;
    }
    await db.runAsync(
      `INSERT INTO reading_session (uid, file_hash, started_at, ended_at, pages_turned,
         positions_read, updated_at, habit_log_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      s.uid,
      s.fileHash,
      s.startedAt,
      s.endedAt,
      s.pagesTurned ?? 0,
      pages,
      s.updatedAt || s.endedAt,
      logId,
    );
    applied++;
  }
  return { applied, logged };
}

async function markDeleted(
  db: SyncDb,
  table: 'reading_bookmark' | 'reading_highlight',
  row: { uid: string; fileHash?: string | null; updatedAt: number },
) {
  await db.runAsync(
    `INSERT INTO ${table} (uid, file_hash, updated_at, deleted) VALUES (?, ?, ?, 1)
     ON CONFLICT (uid) DO UPDATE SET file_hash = COALESCE(excluded.file_hash, file_hash),
       updated_at = excluded.updated_at, deleted = 1`,
    row.uid,
    row.fileHash ?? null,
    row.updatedAt,
  );
}

type Row = Record<string, unknown>;

/**
 * The reading rows changed in FP after change number `since` (from either device), for PageOS
 * to take in. `next` is the cursor for the following call.
 */
export async function readingSince(
  db: SyncDb,
  since: number,
): Promise<{ next: number; payload: ReadingPayload; count: number }> {
  const top = await db.getFirstAsync<{ seq: number | null }>('SELECT MAX(seq) AS seq FROM sync_change');
  const next = top?.seq ?? since;
  const pick = async (table: string, key: string) =>
    db.getAllAsync<Row>(
      `SELECT * FROM ${table} WHERE ${key} IN (
         SELECT rid FROM sync_change WHERE tbl = ? AND seq > ? AND seq <= ?)`,
      table,
      since,
      next,
    );
  const books = (await pick('reading_book', 'file_hash')).map(
    (r): ReadingBook => ({
      fileHash: String(r.file_hash),
      title: r.title as string,
      author: r.author as string | null,
      addedAt: r.added_at as number,
      lastOpenedAt: r.last_opened_at as number | null,
      progress: r.progress as number,
      lastLocator: r.last_locator as string | null,
      status: r.status as string,
      language: r.language as string | null,
      updatedAt: r.updated_at as number,
      deleted: r.deleted as number,
    }),
  );
  const bookmarks = (await pick('reading_bookmark', 'uid')).map(
    (r): ReadingBookmark => ({
      uid: String(r.uid),
      fileHash: r.file_hash as string | null,
      locator: r.locator as string | null,
      chapterTitle: r.chapter_title as string | null,
      createdAt: r.created_at as number | null,
      updatedAt: r.updated_at as number,
      deleted: r.deleted as number,
    }),
  );
  const highlights = (await pick('reading_highlight', 'uid')).map(
    (r): ReadingHighlight => ({
      uid: String(r.uid),
      fileHash: r.file_hash as string | null,
      locator: r.locator as string | null,
      text: r.text as string | null,
      color: r.color as number | null,
      note: r.note as string | null,
      createdAt: r.created_at as number | null,
      updatedAt: r.updated_at as number,
      deleted: r.deleted as number,
    }),
  );
  const sessions = (await pick('reading_session', 'uid')).map(
    (r): ReadingSession => ({
      uid: String(r.uid),
      fileHash: String(r.file_hash),
      startedAt: r.started_at as number,
      endedAt: r.ended_at as number,
      pagesTurned: r.pages_turned as number,
      positionsRead: r.positions_read as number,
      updatedAt: r.updated_at as number,
    }),
  );
  return {
    next,
    payload: { books, bookmarks, highlights, sessions },
    count: books.length + bookmarks.length + highlights.length + sessions.length,
  };
}

/** Book files are named by their SHA-256, lowercase hex. */
export function isFileHash(hash: string): boolean {
  return /^[0-9a-f]{64}$/.test(hash);
}

/** Rows per call into PageOS's provider (a call carries at most about 1 MB). */
const CHUNK = 300;

/** The payload split into calls of at most CHUNK rows, books first. */
export function chunks(payload: ReadingPayload): ReadingPayload[] {
  const rows: [keyof ReadingPayload, unknown][] = [];
  for (const kind of ['books', 'bookmarks', 'highlights', 'sessions'] as const) {
    for (const row of payload[kind] ?? []) rows.push([kind, row]);
  }
  const parts: ReadingPayload[] = [];
  for (let i = 0; i < rows.length; i += CHUNK) {
    const part: Record<string, unknown[]> = {};
    for (const [kind, row] of rows.slice(i, i + CHUNK)) (part[kind] ??= []).push(row);
    parts.push(part as ReadingPayload);
  }
  return parts;
}
