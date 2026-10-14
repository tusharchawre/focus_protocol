import { type SQLiteDatabase, useSQLiteContext } from 'expo-sqlite';
import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { subscribeDbChanges } from './events';

/**
 * Runs `query` and re-runs it whenever `key` changes, a repo write happens, or the app
 * comes back to the foreground (so the 4 AM day rollover is picked up).
 */
export function useDbQuery<T>(key: string, query: (db: SQLiteDatabase) => Promise<T>) {
  const db = useSQLiteContext();
  // Results remember which key they belong to, so a changed key (another habit, a new day)
  // reads as loading instead of showing the previous key's rows.
  const [result, setResult] = useState<{ key: string; data: T }>();
  const [version, setVersion] = useState(0);
  const queryRef = useRef(query);

  useEffect(() => {
    queryRef.current = query;
  });

  useEffect(() => {
    const bump = () => setVersion((v) => v + 1);
    const unsubscribe = subscribeDbChanges(bump);
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active') bump();
    });
    return () => {
      unsubscribe();
      appState.remove();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    queryRef.current(db).then(
      (data) => {
        if (!cancelled) setResult({ key, data });
      },
      (error: unknown) => console.error(`useDbQuery(${key}) failed`, error),
    );
    return () => {
      cancelled = true;
    };
  }, [db, key, version]);

  return result?.key === key ? result.data : undefined;
}
