// expo-sqlite for the Mac. On web (the Mac app's window), metro.config.js resolves 'expo-sqlite'
// here: the same calls (runAsync, getAllAsync, transactions…) send their SQL to the Mac's local
// server (mac/server.ts), which runs it on a real SQLite file. So every repo, migration and query
// is the phone's own code. Only what the app uses is here.
import { createContext, type ReactNode, useContext, useEffect, useState } from 'react';

type Params = unknown[];
type RunResult = { lastInsertRowId: number; changes: number };

/** Positional values, one array, or one object of named values ($name), as expo-sqlite takes. */
function flatten(params: Params): unknown[] | Record<string, unknown> {
  if (params.length === 1 && params[0] !== null && typeof params[0] === 'object') {
    return params[0] as unknown[] | Record<string, unknown>;
  }
  return params;
}

async function call<T>(database: string, op: string, sql: string, params: Params = []): Promise<T> {
  const res = await fetch('/api/sql', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ database, op, sql, params: flatten(params) }),
  });
  const body = (await res.json()) as { ok: boolean; result?: T; error?: string };
  if (!body.ok) throw new Error(`${body.error ?? 'SQL failed'}\n${sql}`);
  return body.result as T;
}

export class SQLiteDatabase {
  constructor(readonly databaseName: string) {}

  execAsync(source: string): Promise<void> {
    return call(this.databaseName, 'exec', source);
  }

  runAsync(sql: string, ...params: Params): Promise<RunResult> {
    return call(this.databaseName, 'run', sql, params);
  }

  getAllAsync<T>(sql: string, ...params: Params): Promise<T[]> {
    return call(this.databaseName, 'all', sql, params);
  }

  getFirstAsync<T>(sql: string, ...params: Params): Promise<T | null> {
    return call(this.databaseName, 'get', sql, params);
  }

  /** One statement, run many times (the event import). */
  async prepareAsync(sql: string) {
    return {
      executeAsync: (...params: Params) => this.runAsync(sql, ...params),
      finalizeAsync: async () => {},
    };
  }

  // One user and one window: the server runs requests in order, so BEGIN … COMMIT around the
  // task is a real transaction. The tracker writes on a connection of its own.
  async withTransactionAsync(task: () => Promise<void>): Promise<void> {
    await this.execAsync('BEGIN');
    try {
      await task();
      await this.execAsync('COMMIT');
    } catch (error) {
      await this.execAsync('ROLLBACK').catch(() => {});
      throw error;
    }
  }

  async withExclusiveTransactionAsync(task: (tx: SQLiteDatabase) => Promise<void>): Promise<void> {
    await this.execAsync('BEGIN IMMEDIATE');
    try {
      await task(this);
      await this.execAsync('COMMIT');
    } catch (error) {
      await this.execAsync('ROLLBACK').catch(() => {});
      throw error;
    }
  }

  async closeAsync(): Promise<void> {}
}

export async function openDatabaseAsync(databaseName: string): Promise<SQLiteDatabase> {
  return new SQLiteDatabase(databaseName);
}

/** The Mac keeps its file in ~/Library/Application Support/Focus Protocol; no copies from here. */
export async function backupDatabaseAsync(): Promise<void> {
  throw new Error('Backups of the Mac database are made by the Mac app.');
}

export const defaultDatabaseDirectory = '';

const Context = createContext<SQLiteDatabase | null>(null);

export function SQLiteProvider({
  databaseName,
  onInit,
  children,
}: {
  databaseName: string;
  onInit?: (db: SQLiteDatabase) => Promise<void>;
  options?: unknown;
  children: ReactNode;
}) {
  const [db, setDb] = useState<SQLiteDatabase | null>(null);
  const [error, setError] = useState<Error | null>(null);
  useEffect(() => {
    let live = true;
    const next = new SQLiteDatabase(databaseName);
    (onInit ? onInit(next) : Promise.resolve())
      .then(() => live && setDb(next))
      .catch((e: Error) => live && setError(e));
    return () => {
      live = false;
    };
  }, [databaseName, onInit]);
  if (error) throw error;
  return db ? <Context.Provider value={db}>{children}</Context.Provider> : null;
}

export function useSQLiteContext(): SQLiteDatabase {
  const db = useContext(Context);
  if (!db) throw new Error('useSQLiteContext needs an SQLiteProvider above it');
  return db;
}
