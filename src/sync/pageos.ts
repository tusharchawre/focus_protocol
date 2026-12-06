// The phone's side of PageOS (the reading app): its library comes in through PageOS's content
// provider (modules/usage-tracker PageosBridge.kt) and rides the Mac sync in the reading_*
// tables (src/sync/reading.ts). Runs around each Mac sync, and on its own when there's no Mac:
// pages read in PageOS still reach the reading habit.
import type { SQLiteDatabase } from 'expo-sqlite';
import { Platform } from 'react-native';

import { notifyDbChanged } from '@/db/events';

import { UsageTracker } from '../../modules/usage-tracker';

import { getState, setState } from './changes';
import { getPairing, type MacPairing } from './engine';
import {
  chunks,
  isFileHash,
  mergeFromPageos,
  type ReadingPayload,
  readingOptions,
  readingSince,
} from './reading';

/** The books PageOS has (by hash), from the last time it was asked. */
let pageosHashes: Set<string> | null = null;

const available = () => Platform.OS === 'android' && !!UsageTracker?.pageosChanges;

let taking: Promise<number> | null = null;
let giving: Promise<void> | null = null;

/** Before the Mac sync: PageOS's new rows into FP, and the pages of its new sessions. */
export function takeFromPageos(db: SQLiteDatabase): Promise<number> {
  taking ??= take(db).finally(() => (taking = null));
  return taking;
}

/**
 * After the Mac sync: what changed in FP (the Mac's edits) back to PageOS, with the book files
 * it lacks; and the files the Mac lacks, from PageOS to the Mac.
 */
export function giveToPageos(db: SQLiteDatabase): Promise<void> {
  giving ??= give(db).finally(() => (giving = null));
  return giving;
}

async function take(db: SQLiteDatabase): Promise<number> {
  if (!available()) return 0;
  const since = Number((await getState(db, 'pageosTaken')) ?? 0);
  const text = await UsageTracker!.pageosChanges!(since);
  if (!text) {
    pageosHashes = null;
    return 0;
  }
  const { now, hashes, payload } = JSON.parse(text) as {
    now: number;
    hashes: string[];
    payload: ReadingPayload;
  };
  pageosHashes = new Set(hashes);
  let applied = 0;
  let logged = 0;
  await db.withExclusiveTransactionAsync(async (tx) => {
    const result = await mergeFromPageos(tx, payload, await readingOptions(tx));
    applied = result.applied;
    logged = result.logged;
    await setState(tx, 'pageosTaken', String(now));
  });
  if (logged) notifyDbChanged('logs');
  else if (applied) notifyDbChanged('all');
  return applied;
}

async function give(db: SQLiteDatabase): Promise<void> {
  if (!available() || !pageosHashes) return;
  const have = pageosHashes;
  const code = await getPairing(db);
  const bases = code ? macBases(code) : [];

  const since = Number((await getState(db, 'pageosGiven')) ?? 0);
  const { next, payload, count } = await readingSince(db, since);
  if (count) {
    for (const b of payload.books ?? []) {
      if (b.deleted || have.has(b.fileHash) || !isFileHash(b.fileHash) || !code) continue;
      if (await UsageTracker!.pageosFetchFile!(b.fileHash, bases, code.token)) have.add(b.fileHash);
    }
    let complete = true;
    for (const part of chunks(payload)) {
      const answer = await UsageTracker!.pageosApply!(JSON.stringify(part));
      const missing = answer ? ((JSON.parse(answer) as { missing?: string[] }).missing ?? []) : null;
      if (!missing || missing.length) complete = false;
    }
    // Something PageOS couldn't take yet (a book whose file hasn't reached the Mac): the same
    // rows again next time; PageOS skips what it already has.
    if (complete) await setState(db, 'pageosGiven', String(next));
  } else {
    await setState(db, 'pageosGiven', String(next));
  }

  if (code) await sendMissingFiles(db, code, bases, have);
}

/** PageOS's books the Mac doesn't have a file for yet (deleted ones aren't sent). */
async function sendMissingFiles(db: SQLiteDatabase, code: MacPairing, bases: string[], have: Set<string>) {
  let onMac: Set<string> | null = null;
  for (const base of bases) {
    try {
      const res = await fetch(`${base}/sync/reading/files`, {
        headers: { authorization: `Bearer ${code.token}` },
      });
      if (!res.ok) continue;
      onMac = new Set(((await res.json()) as { hashes?: string[] }).hashes ?? []);
      break;
    } catch {
      // The other address, or the Mac is away.
    }
  }
  if (!onMac) return;
  const live = await db.getAllAsync<{ file_hash: string }>(
    'SELECT file_hash FROM reading_book WHERE deleted = 0',
  );
  for (const { file_hash: hash } of live) {
    if (onMac.has(hash) || !have.has(hash)) continue;
    await UsageTracker!.pageosSendFile!(hash, bases, code.token);
  }
}

function macBases(code: MacPairing): string[] {
  return [code.host, code.hostname].filter(Boolean).map((h) => `http://${h}:${code.port}`);
}
