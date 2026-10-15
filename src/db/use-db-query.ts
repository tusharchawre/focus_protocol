import { type SQLiteDatabase, useSQLiteContext } from 'expo-sqlite';
import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { type DbTopic, subscribeDbChanges } from './events';

// ─── Shared cache ────────────────────────────────────────────────────────────
// Results are kept per database and key, so a screen that asks for what another screen already
// loaded (the Activity sheet after Today) gets it on its first frame. Each result remembers the
// change counters it was read at: it's reused as long as none of its topics has been written
// since, and shown while a fresh copy loads when one has.

const counters = new Map<DbTopic, number>();
let everything = 0;

subscribeDbChanges((topic) => {
  if (topic === 'all') everything++;
  else counters.set(topic, (counters.get(topic) ?? 0) + 1);
});
// Back in the foreground: the day may have rolled over, the background task may have synced.
AppState.addEventListener('change', (state) => {
  if (state === 'active') everything++;
});

function stampFor(topicsKey: string) {
  const topics = topicsKey ? (topicsKey.split(',') as DbTopic[]) : [...counters.keys()];
  return `${everything}|${topics.map((t) => `${t}:${counters.get(t) ?? 0}`).join(',')}`;
}

type Entry = { data: unknown; stamp: string };
const MAX_ENTRIES = 200;
const caches = new WeakMap<SQLiteDatabase, Map<string, Entry>>();
const inFlight = new WeakMap<
  SQLiteDatabase,
  Map<string, { stamp: string; promise: Promise<unknown> }>
>();

function cacheFor(db: SQLiteDatabase) {
  let cache = caches.get(db);
  if (!cache) caches.set(db, (cache = new Map()));
  return cache;
}

function remember(db: SQLiteDatabase, key: string, entry: Entry) {
  const cache = cacheFor(db);
  cache.delete(key);
  cache.set(key, entry);
  if (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value!);
}

/** One read per key and stamp: two screens asking at once share it. */
function load<T>(db: SQLiteDatabase, key: string, stamp: string, query: () => Promise<T>) {
  let running = inFlight.get(db);
  if (!running) inFlight.set(db, (running = new Map()));
  const current = running.get(key);
  if (current?.stamp === stamp) return current.promise as Promise<T>;
  const promise = query().finally(() => {
    if (running.get(key)?.promise === promise) running.delete(key);
  });
  running.set(key, { stamp, promise });
  return promise;
}

/**
 * Runs `query` and re-runs it whenever `key` changes, a repo write happens, or the app
 * comes back to the foreground (so the 4 AM day rollover is picked up). With `topics`, only
 * writes to those topics (or 'all') re-run it. Results are shared between screens: a key
 * already loaded shows straight away, and only reloads if its topics changed since.
 */
export function useDbQuery<T>(
  key: string,
  query: (db: SQLiteDatabase) => Promise<T>,
  topics?: DbTopic[],
) {
  const db = useSQLiteContext();
  // Results remember which key they belong to, so a changed key (another habit, a new day)
  // reads as loading, or as its cached copy, instead of showing the previous key's rows.
  const [result, setResult] = useState<{ key: string; data: T }>();
  const [version, setVersion] = useState(0);
  const queryRef = useRef(query);

  useEffect(() => {
    queryRef.current = query;
  });

  const topicsKey = topics?.join(',') ?? '';
  useEffect(() => {
    const wanted = topicsKey ? new Set(topicsKey.split(',')) : null;
    const bump = () => setVersion((v) => v + 1);
    const unsubscribe = subscribeDbChanges((topic) => {
      if (!wanted || topic === 'all' || wanted.has(topic)) bump();
    });
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active') bump();
    });
    return () => {
      unsubscribe();
      appState.remove();
    };
  }, [topicsKey]);

  useEffect(() => {
    const stamp = stampFor(topicsKey);
    const cached = cacheFor(db).get(key);
    // Still fresh (nothing it reads from was written since): no query, just take it.
    const read =
      cached?.stamp === stamp
        ? Promise.resolve(cached.data as T)
        : load(db, key, stamp, () => queryRef.current(db));
    let cancelled = false;
    read.then(
      (data) => {
        remember(db, key, { data, stamp });
        if (!cancelled) setResult({ key, data });
      },
      (error: unknown) => console.error(`useDbQuery(${key}) failed`, error),
    );
    return () => {
      cancelled = true;
    };
  }, [db, key, version, topicsKey]);

  if (result?.key === key) return result.data;
  // First frame for this key: whatever is cached (possibly stale; a fresh copy is on its way).
  return cacheFor(db).get(key)?.data as T | undefined;
}
