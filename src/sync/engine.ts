// The phone's side of sync with the Mac (the Mac's server is the hub, mac/server.ts). One run
// pulls the Mac's changes, then pushes the phone's, in batches, each batch in one transaction
// with how far it got. Runs on open, on returning to the app, every minute while it's open, a few
// seconds after any change, and from the background task. Wi-Fi only; nothing leaves the house.
import type { SQLiteDatabase } from 'expo-sqlite';

import { notifyDbChanged } from '@/db/events';

import { apply, type Batch, collect, getState, setState } from './changes';
import { forMac, forPhone } from './ids';

/** What the Mac's QR holds (mac/server.ts pairCode). */
export type MacPairing = {
  app: 'focus-protocol';
  host: string | null;
  hostname: string;
  port: number;
  token: string;
  name: string;
};

export type SyncResult =
  | { state: 'unpaired' }
  | { state: 'ok'; received: number; sent: number }
  | { state: 'unreachable'; message: string }
  | { state: 'error'; message: string };

const TIMEOUT_MS = 8000;
const PUSH_BATCH = 1000;

/** The QR's text (or the same code pasted); null if it isn't a Focus Protocol Mac. */
export function parsePairCode(text: string): MacPairing | null {
  try {
    const code = JSON.parse(text.trim()) as Partial<MacPairing>;
    if (code.app === 'focus-protocol' && code.token && code.port && (code.host || code.hostname)) {
      return code as MacPairing;
    }
  } catch {
    // not JSON
  }
  return null;
}

export async function getPairing(db: SQLiteDatabase): Promise<MacPairing | null> {
  const text = await getState(db, 'mac');
  return text ? parsePairCode(text) : null;
}

/** Pairs with a Mac; the next sync sends everything (a new Mac starts empty). */
export async function pair(db: SQLiteDatabase, code: MacPairing) {
  await setState(db, 'mac', JSON.stringify(code));
  await setState(db, 'pushed', '0');
  await setState(db, 'pulled', '0');
  await setState(db, 'lastError', null);
}

export async function unpair(db: SQLiteDatabase) {
  for (const key of ['mac', 'pushed', 'pulled', 'lastSync', 'lastError']) {
    await setState(db, key, null);
  }
}

class Unreachable extends Error {}

/** One request to the Mac: its Wi-Fi address first, then its name (Tushars-MacBook.local). */
async function request<T>(code: MacPairing, path: string, init: RequestInit = {}): Promise<T> {
  let last: unknown = null;
  for (const host of [code.host, code.hostname].filter(Boolean)) {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
    try {
      const res = await fetch(`http://${host}:${code.port}${path}`, {
        ...init,
        signal: abort.signal,
      });
      const body = (await res.json()) as { ok: boolean; error?: string } & T;
      if (!res.ok || !body.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
      return body;
    } catch (error) {
      last = error;
      // A refusal from the Mac (wrong token, app to update) won't change with the other address.
      if (error instanceof Error && !/abort|network|fetch|failed to connect/i.test(error.message)) {
        throw error;
      }
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Unreachable(last instanceof Error ? last.message : 'No answer');
}

let running: Promise<SyncResult> | null = null;

/** Syncs once with the paired Mac; a call while one is running waits for that one. */
export function syncWithMac(db: SQLiteDatabase): Promise<SyncResult> {
  running ??= run(db).finally(() => {
    running = null;
  });
  return running;
}

async function run(db: SQLiteDatabase): Promise<SyncResult> {
  const code = await getPairing(db);
  if (!code) return { state: 'unpaired' };
  const schema = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  const headers = {
    authorization: `Bearer ${code.token}`,
    'x-schema': String(schema?.user_version ?? 0),
    'content-type': 'application/json',
  };
  let received = 0;
  let sent = 0;
  try {
    // The Mac's changes first, so a conflict is judged with both sides' latest in view.
    let pulled = Number((await getState(db, 'pulled')) ?? 0);
    for (;;) {
      const batch = await request<Batch>(code, `/sync/pull?since=${pulled}&limit=2000`, {
        headers,
      });
      const next = String(batch.next);
      await db.withExclusiveTransactionAsync(async (tx) => {
        if (batch.changes.length) await apply(tx, batch.changes.map(forPhone));
        await setState(tx, 'pulled', next);
      });
      received += batch.changes.length;
      pulled = batch.next;
      if (!batch.more) break;
    }
    let pushed = Number((await getState(db, 'pushed')) ?? 0);
    for (;;) {
      const batch = await collect(db, pushed, PUSH_BATCH);
      if (batch.changes.length) {
        await request(code, '/sync/push', {
          method: 'POST',
          headers,
          body: JSON.stringify({ changes: batch.changes.map(forMac) }),
        });
        sent += batch.changes.length;
      }
      await setState(db, 'pushed', String(batch.next));
      pushed = batch.next;
      if (!batch.more) break;
    }
    await setState(db, 'lastSync', String(Date.now()));
    await setState(db, 'lastError', null);
    if (received) notifyDbChanged('all');
    return { state: 'ok', received, sent };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await setState(db, 'lastError', message).catch(() => {});
    if (received) notifyDbChanged('all');
    return error instanceof Unreachable
      ? { state: 'unreachable', message }
      : { state: 'error', message };
  }
}
