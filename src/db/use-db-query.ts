import { type SQLiteDatabase, useSQLiteContext } from 'expo-sqlite';
import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { type DbTopic, notifyDbChanged, subscribeDbChanges } from './events';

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
// Back in the foreground, only another connection's writes (the background task) need a full
// reload: SQLite's data_version changes exactly then. Writes made here already said what they
// changed, and day-keyed queries pick up a new day by themselves.
const dataVersions = new Map<SQLiteDatabase, number>();
async function readDataVersion(db: SQLiteDatabase) {
  const row = await db.getFirstAsync<{ data_version: number }>('PRAGMA data_version');
  return row?.data_version ?? 0;
}
function watchDataVersion(db: SQLiteDatabase) {
  if (dataVersions.has(db)) return;
  dataVersions.set(db, -1);
  readDataVersion(db).then(
    (v) => dataVersions.set(db, v),
    () => undefined,
  );
}
AppState.addEventListener('change', (state) => {
  if (state !== 'active') return;
  for (const db of dataVersions.keys()) {
    readDataVersion(db).then(
      (version) => {
        const before = dataVersions.get(db);
        dataVersions.set(db, version);
        if (before !== undefined && before >= 0 && version !== before) notifyDbChanged();
      },
      () => undefined,
    );
  }
});

/** Dev only: a query this slow gets a console warning with its key. */
const SLOW_QUERY_MS = 150;

function stampFor(topicsKey: string) {
  const topics = topicsKey.split(',') as DbTopic[];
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
  const started = Date.now();
  const promise = query().finally(() => {
    if (__DEV__ && Date.now() - started > SLOW_QUERY_MS) {
      console.warn(`useDbQuery(${key}) took ${Date.now() - started}ms`);
    }
    if (running.get(key)?.promise === promise) running.delete(key);
  });
  running.set(key, { stamp, promise });
  return promise;
}

/**
 * Runs `query` and re-runs it whenever `key` changes or one of `topics` is written (or 'all',
 * e.g. a restore, or another connection's writes seen on return to the app). Results are
 * shared between screens: a key already loaded shows straight away, and only reloads if its
 * topics changed since. Every query names its topics, so a write reloads only what it touched.
 */
export function useDbQuery<T>(
  key: string,
  query: (db: SQLiteDatabase) => Promise<T>,
  topics: DbTopic[],
  {
    paused = false,
  }: {
    /**
     * Neither reads nor listens while true (a tab that stays mounted out of sight); returns what
     * it has. Turning it off catches up with any write made meanwhile.
     */
    paused?: boolean;
  } = {},
) {
  const db = useSQLiteContext();
  watchDataVersion(db);
  // Results remember which key they belong to, so a changed key (another habit, a new day)
  // reads as loading, or as its cached copy, instead of showing the previous key's rows.
  const [result, setResult] = useState<{ key: string; data: T }>();
  const [version, setVersion] = useState(0);
  const queryRef = useRef(query);
  const retried = useRef(false);

  useEffect(() => {
    queryRef.current = query;
  });

  const topicsKey = topics.join(',');
  useEffect(() => {
    if (paused) return;
    const wanted = new Set(topicsKey.split(','));
    return subscribeDbChanges((topic) => {
      if (topic === 'all' || wanted.has(topic)) setVersion((v) => v + 1);
    });
  }, [topicsKey, paused]);

  useEffect(() => {
    if (paused) return;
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
      (error: unknown) => {
        // A handle freed under the query (a reload, a connection closed elsewhere): try once
        // more on the next tick rather than leave the screen empty.
        if (!retried.current && /released|closed resource/i.test(String(error))) {
          retried.current = true;
          setTimeout(() => !cancelled && setVersion((v) => v + 1), 50);
          return;
        }
        console.error(`useDbQuery(${key}) failed`, error);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [db, key, version, topicsKey, paused]);

  if (result?.key === key) return result.data;
  // First frame for this key: whatever is cached (possibly stale; a fresh copy is on its way).
  return cacheFor(db).get(key)?.data as T | undefined;
}

/**
 * Loads `key` into the shared cache without a screen asking for it (e.g. the week next to the
 * one shown, when idle), so a later useDbQuery for it has it on its first frame. A result still
 * fresh for its topics is reused, not read again.
 */
export function prefetchDbQuery<T>(
  db: SQLiteDatabase,
  key: string,
  query: (db: SQLiteDatabase) => Promise<T>,
  topics: DbTopic[],
): Promise<T> {
  watchDataVersion(db);
  const stamp = stampFor(topics.join(','));
  const cached = cacheFor(db).get(key);
  if (cached?.stamp === stamp) return Promise.resolve(cached.data as T);
  return load(db, key, stamp, () => query(db)).then((data) => {
    remember(db, key, { data, stamp });
    return data;
  });
}
