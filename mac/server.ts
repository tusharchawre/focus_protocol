// Focus Protocol for Mac: the local server. It serves the app's web build (the window shows it)
// and runs the app's SQL on the Mac's database, ~/Library/Application Support/Focus Protocol.
// Loopback only: nothing on the network can reach it. Compiled to one binary by build-app.ts and
// kept running by the menu-bar app (app/main.swift).
import { Database } from 'bun:sqlite';
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, normalize } from 'node:path';

const PORT = Number(process.env.FP_PORT ?? 47300);
const WEB = process.env.FP_WEB_DIR ?? join(import.meta.dir, 'build', 'web');
const DATA =
  process.env.FP_DATA_DIR ?? join(homedir(), 'Library', 'Application Support', 'Focus Protocol');

mkdirSync(DATA, { recursive: true });

const databases = new Map<string, Database>();

/** The app's database by name (the real one, or a dev copy), opened once, in WAL like the phone. */
export function database(name: string): Database {
  const file = name.replace(/[^A-Za-z0-9._-]/g, '') || 'focus-protocol.db';
  let db = databases.get(file);
  if (!db) {
    db = new Database(join(DATA, file), { create: true });
    db.exec('PRAGMA journal_mode = WAL');
    databases.set(file, db);
  }
  return db;
}

type SqlRequest = {
  database?: string;
  op: 'exec' | 'run' | 'all' | 'get';
  sql: string;
  params?: unknown[] | Record<string, unknown>;
};

type Bind = Parameters<ReturnType<Database['query']>['all']>;

/** One call from src/db/remote-sqlite.tsx: the same op expo-sqlite would run on the phone. */
export function runSql(req: SqlRequest): unknown {
  const db = database(req.database ?? 'focus-protocol.db');
  const params = req.params ?? [];
  const args = (Array.isArray(params) ? params : [params]) as Bind;
  switch (req.op) {
    case 'exec':
      db.exec(req.sql);
      return null;
    case 'run': {
      const r = db.query(req.sql).run(...args);
      return { lastInsertRowId: Number(r.lastInsertRowid), changes: r.changes };
    }
    case 'all':
      return db.query(req.sql).all(...args);
    case 'get':
      return db.query(req.sql).get(...args) ?? null;
  }
}

/** A file of the web build for a path: exact, then .html, then /index.html, else the app shell. */
function webFile(pathname: string): string {
  const clean = normalize(decodeURIComponent(pathname)).replace(/^(\.\.[/\\])+/, '');
  const base = join(WEB, clean);
  for (const candidate of [base, `${base}.html`, join(base, 'index.html')]) {
    if (candidate.startsWith(WEB) && existsSync(candidate) && statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return join(WEB, 'index.html');
}

export function startServer(port = PORT) {
  return Bun.serve({
    hostname: '127.0.0.1',
    port,
    async fetch(req) {
      const url = new URL(req.url);
      if (url.pathname === '/api/sql' && req.method === 'POST') {
        try {
          const result = runSql((await req.json()) as SqlRequest);
          return Response.json({ ok: true, result });
        } catch (error) {
          const message = String((error as Error).message ?? error);
          console.log(`SQL failed: ${message}`);
          return Response.json({ ok: false, error: message });
        }
      }
      if (url.pathname === '/api/status') {
        return Response.json({ ok: true, app: 'focus-protocol', data: DATA });
      }
      return new Response(Bun.file(webFile(url.pathname)));
    },
  });
}

if (import.meta.main) {
  const server = startServer();
  console.log(`Listening on http://127.0.0.1:${server.port} · data in ${DATA}`);
}
