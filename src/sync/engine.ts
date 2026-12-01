// The phone's side of sync with the Mac (the Mac's server is the hub, mac/server.ts). One run
// pulls the Mac's changes, then pushes the phone's, in batches, each batch in one transaction
// with how far it got. Runs on open, on returning to the app, every minute while it's open, a few
// seconds after any change, and from the background task. Wi-Fi only; nothing leaves the house.
import type { SQLiteDatabase } from 'expo-sqlite';

import { notifyDbChanged } from '@/db/events';

import { apply, type Batch, collect, countPending, getState, setState } from './changes';
import { forMac, forPhone } from './ids';
import { setSyncProgress, SHOW_FROM } from './progress';
import { pack, type Packed, readChanges } from './wire';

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
  | { state: 'ok'; received: number; sent: number; full: boolean }
  | { state: 'unreachable'; message: string }
  | { state: 'error'; message: string };

const TIMEOUT_MS = 8000;
/** Changes per request each way: few requests even for a big first sync. */
const PUSH_BATCH = 3000;
const PULL_BATCH = 5000;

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
  // The first sync sends everything anyway: today's full sync is that one.
  await setState(db, 'lastFullSync', String(Date.now()));
}

export async function unpair(db: SQLiteDatabase) {
  for (const key of ['mac', 'pushed', 'pulled', 'lastSync', 'lastError', 'lastFullSync']) {
    await setState(db, key, null);
  }
}

class Unreachable extends Error {}

/** This phone's name for the Mac's device list ("vivo I2011"), set by the app at start. */
let device = 'Phone';
export function setDeviceName(name: string) {
  if (name) device = name;
}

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

/**
 * Syncs once with the paired Mac: only what changed since the last sync, both ways. A call while
 * one is running waits for that one. `full` (Settings › Mac › Full sync now) sends everything
 * both sides have again, filling in whatever the other side is missing; what's already there is
 * passed over (apply's 'same'), so it only costs the time.
 */
export function syncWithMac(db: SQLiteDatabase, options: { full?: boolean } = {}) {
  running ??= run(db, options).finally(() => {
    running = null;
    setSyncProgress(null);
  });
  return running;
}

async function run(db: SQLiteDatabase, options: { full?: boolean }): Promise<SyncResult> {
  const code = await getPairing(db);
  if (!code) return { state: 'unpaired' };
  const full = options.full ?? false;
  const schema = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  const headers = {
    authorization: `Bearer ${code.token}`,
    'x-schema': String(schema?.user_version ?? 0),
    'content-type': 'application/json',
    // Shown in the Mac's linked devices: "vivo I2011".
    'x-device': device,
  };
  let received = 0;
  let sent = 0;
  try {
    // A full sync starts both ways from the beginning; the counters only ever move forward.
    const pulledAt = Number((await getState(db, 'pulled')) ?? 0);
    const pushedAt = Number((await getState(db, 'pushed')) ?? 0);
    let pulled = full ? 0 : pulledAt;
    let pushed = full ? 0 : pushedAt;
    const toPush = await countPending(db, pushed);
    const hello = await request<{ pending?: number }>(
      code,
      `/sync/hello?since=${pulled}&push=${toPush}&full=${full ? 1 : 0}`,
      { headers },
    );
    const total = (hello.pending ?? 0) + toPush;
    let done = 0;
    const step = (count: number) => {
      done += count;
      if (total >= SHOW_FROM) setSyncProgress({ done: Math.min(done, total), total, full });
    };
    step(0);

    // The Mac's changes first, so a conflict is judged with both sides' latest in view. Nothing
    // new either way (most syncs): hello was the only request.
    // (An older Mac that doesn't count: pull anyway.)
    while (hello.pending ?? 1) {
      const batch = await request<Omit<Batch, 'changes'> & Packed>(
        code,
        `/sync/pull?since=${pulled}&limit=${PULL_BATCH}&wire=2`,
        { headers },
      );
      const changes = readChanges(batch);
      const next = String(Math.max(batch.next, pulledAt));
      await db.withExclusiveTransactionAsync(async (tx) => {
        if (changes.length) {
          const result = await apply(tx, changes.map(forPhone));
          received += result.applied;
        }
        await setState(tx, 'pulled', next);
      });
      step(changes.length);
      pulled = batch.next;
      if (!batch.more) break;
    }
    while (toPush) {
      const batch = await collect(db, pushed, PUSH_BATCH);
      if (batch.changes.length) {
        await request(code, '/sync/push', {
          method: 'POST',
          headers,
          body: JSON.stringify(pack(batch.changes.map(forMac))),
        });
        sent += batch.changes.length;
      }
      await setState(db, 'pushed', String(Math.max(batch.next, pushedAt)));
      step(batch.changes.length);
      pushed = batch.next;
      if (!batch.more) break;
    }
    if (done > 0 || full) {
      await request(code, '/sync/done', {
        method: 'POST',
        headers,
        body: JSON.stringify({ full }),
      });
    }
    if (full) await setState(db, 'lastFullSync', String(Date.now()));
    await setState(db, 'lastSync', String(Date.now()));
    await setState(db, 'lastError', null);
    if (received) notifyDbChanged('all');
    return { state: 'ok', received, sent, full };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await setState(db, 'lastError', message).catch(() => {});
    if (received) notifyDbChanged('all');
    return error instanceof Unreachable
      ? { state: 'unreachable', message }
      : { state: 'error', message };
  }
}
