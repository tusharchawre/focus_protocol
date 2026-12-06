// Focus Protocol for Mac: the local server. Kept running by the menu-bar app (app/main.swift),
// compiled to one binary by build-app.ts.
//
// - Loopback (127.0.0.1:47300), for the window only: the app's web build, the app's SQL on the
//   Mac's database (~/Library/Application Support/Focus Protocol), and the pairing QR.
// - Wi-Fi (0.0.0.0:47310), for the paired phone only (token): /sync/pull and /sync/push, the
//   same collect/apply code the phone runs (src/sync/).
import { Database } from 'bun:sqlite';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir, hostname, networkInterfaces } from 'node:os';
import { join, normalize } from 'node:path';
import QRCode from 'qrcode';

import { apply, collect, countPending, getState, setState, type SyncDb } from '../src/sync/changes';
import { pack, readChanges } from '../src/sync/wire';

import { type Activity, MacActivity, type Media } from './activity';
import { blockPage } from './block-page';
import { bookFile, bookHashes, readingApi } from './reading';
import { MAC_FIRST_ID } from '../src/sync/tables';

const PORT = Number(process.env.FP_PORT ?? 47300);
const SYNC_PORT = Number(process.env.FP_SYNC_PORT ?? 47310);
const WEB = process.env.FP_WEB_DIR ?? join(import.meta.dir, 'build', 'web');
const DATA =
  process.env.FP_DATA_DIR ?? join(homedir(), 'Library', 'Application Support', 'Focus Protocol');
const MAIN_DB = 'focus-protocol.db';
/** The app's fonts for the block page: in the app bundle, or the repo's while developing. */
const FONTS = process.env.FP_FONTS_DIR ?? join(import.meta.dir, '..', 'assets', 'fonts');

mkdirSync(DATA, { recursive: true });

type Bind = Parameters<ReturnType<Database['query']>['all']>;

const databases = new Map<string, Database>();

/** The app's database by name (the real one, or a dev copy), opened once, in WAL like the phone. */
export function database(name: string): Database {
  const file = name.replace(/[^A-Za-z0-9._-]/g, '') || MAIN_DB;
  let db = databases.get(file);
  if (!db) {
    db = new Database(join(DATA, file), { create: true });
    db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
    databases.set(file, db);
    seedMacIds(db);
  }
  return db;
}

/**
 * New rows made on the Mac are numbered from MAC_FIRST_ID up in every AUTOINCREMENT table, so
 * they never clash with the phone's (src/sync/ids.ts). Rows from the phone keep their own ids.
 */
export function seedMacIds(db: Database) {
  const tables = db
    .query("SELECT name FROM sqlite_master WHERE type = 'table' AND sql LIKE '%AUTOINCREMENT%'")
    .all() as { name: string }[];
  for (const { name } of tables) {
    db.query(
      'INSERT INTO sqlite_sequence (name, seq) SELECT ?1, ?2 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = ?1)',
    ).run(name, MAC_FIRST_ID);
    db.query('UPDATE sqlite_sequence SET seq = ?2 WHERE name = ?1 AND seq < ?2').run(
      name,
      MAC_FIRST_ID,
    );
  }
}

type SqlRequest = {
  database?: string;
  op: 'exec' | 'run' | 'all' | 'get';
  sql: string;
  params?: unknown[] | Record<string, unknown>;
};

/** One call from src/db/remote-sqlite.tsx: the same op expo-sqlite would run on the phone. */
export function runSql(req: SqlRequest): unknown {
  const db = database(req.database ?? MAIN_DB);
  const params = req.params ?? [];
  const args = (Array.isArray(params) ? params : [params]) as Bind;
  switch (req.op) {
    case 'exec':
      db.exec(req.sql);
      // A migration made tables: number the Mac's new rows from MAC_FIRST_ID.
      if (/CREATE TABLE/i.test(req.sql)) seedMacIds(db);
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

/** expo-sqlite's async API over a bun:sqlite connection, for the shared sync code. */
function asyncDb(raw: Database): SyncDb {
  return {
    async execAsync(sql) {
      raw.exec(sql);
    },
    async runAsync(sql, ...params) {
      const r = raw.query(sql).run(...(params as Bind));
      return { lastInsertRowId: Number(r.lastInsertRowid), changes: r.changes };
    },
    async getAllAsync<T>(sql: string, ...params: unknown[]) {
      return raw.query(sql).all(...(params as Bind)) as T[];
    },
    async getFirstAsync<T>(sql: string, ...params: unknown[]) {
      return (raw.query(sql).get(...(params as Bind)) ?? null) as T | null;
    },
  };
}

// Sync has a connection of its own: the window's transactions (BEGIN … COMMIT over several
// requests) and a sync batch must never share one.
let syncRaw: Database | null = null;
function syncDb() {
  if (!syncRaw) {
    syncRaw = new Database(join(DATA, MAIN_DB), { create: true });
    syncRaw.exec(
      'PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;',
    );
  }
  return syncRaw;
}

let activityHandler: MacActivity | null = null;
/** The Mac's tracker and blocker (mac/activity.ts), on the sync connection. */
function activity() {
  activityHandler ??= new MacActivity(
    syncDb(),
    join(DATA, 'blocks.jsonl'),
    `http://127.0.0.1:${PORT}`,
  );
  return activityHandler;
}

type MacApp = { packageName: string; label: string };
let appsCache: { at: number; apps: MacApp[] } | null = null;

/** Apps in /Applications (and the user's), by name: for the blocked-apps picker. */
function macApps(): MacApp[] {
  if (appsCache && Date.now() - appsCache.at < 10 * 60_000) return appsCache.apps;
  const dirs = [
    '/Applications',
    '/Applications/Utilities',
    '/System/Applications',
    join(homedir(), 'Applications'),
  ];
  const apps = new Map<string, MacApp>();
  for (const dir of dirs) {
    let entries: string[] = [];
    try {
      entries = readdirSync(dir).filter((e) => e.endsWith('.app'));
    } catch {
      continue;
    }
    for (const entry of entries) {
      const plist = join(dir, entry, 'Contents', 'Info.plist');
      const out = Bun.spawnSync(['plutil', '-convert', 'json', '-o', '-', plist]).stdout.toString();
      try {
        const info = JSON.parse(out) as {
          CFBundleIdentifier?: string;
          CFBundleName?: string;
          CFBundleDisplayName?: string;
        };
        const id = info.CFBundleIdentifier;
        if (id && !apps.has(id)) {
          apps.set(id, {
            packageName: id,
            label: info.CFBundleDisplayName ?? info.CFBundleName ?? entry.replace(/\.app$/, ''),
          });
        }
      } catch {
        // not a readable app
      }
    }
  }
  const list = [...apps.values()].sort((a, b) => a.label.localeCompare(b.label));
  appsCache = { at: Date.now(), apps: list };
  return list;
}

const schemaVersion = () =>
  (syncDb().query('PRAGMA user_version').get() as { user_version: number }).user_version;

// MARK: pairing

type Pairing = { token: string };

/** The pairing token, made once: in the QR, and required on every sync request. */
function pairing(): Pairing {
  const file = join(DATA, 'mac.json');
  if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8')) as Pairing;
  return newPairing();
}

/** A new token: the linked phone can't sync any more until it scans the new code. */
function newPairing(): Pairing {
  const made = { token: crypto.randomUUID().replace(/-/g, '') };
  writeFileSync(join(DATA, 'mac.json'), JSON.stringify(made, null, 2), { mode: 0o600 });
  return made;
}

/** Unlinks the phone: a new token, and the Mac forgets it (its synced data stays). */
async function unlinkPhone() {
  newPairing();
  const db = asyncDb(syncDb());
  for (const key of ['phoneName', 'phoneLinkedAt', 'lastPhoneSync', 'lastFullSync']) {
    await setState(db, key, null);
  }
}

/** The Mac's address on the Wi-Fi (en0 first). */
function lanAddress(): string | null {
  const nets = networkInterfaces();
  const names = Object.keys(nets).sort((a, b) => (a === 'en0' ? -1 : b === 'en0' ? 1 : 0));
  for (const name of names) {
    for (const net of nets[name] ?? []) {
      if (net.family === 'IPv4' && !net.internal) return net.address;
    }
  }
  return null;
}

/** One of the Mac's names from System Settings › Sharing (scutil), or null. */
function scutil(key: 'ComputerName' | 'LocalHostName'): string | null {
  try {
    const out = Bun.spawnSync(['scutil', '--get', key]).stdout.toString().trim();
    return out || null;
  } catch {
    return null;
  }
}

/** What the phone scans: where the Mac is (Wi-Fi address, then its .local name) and the token. */
export function pairCode() {
  const local = scutil('LocalHostName');
  return {
    app: 'focus-protocol',
    host: lanAddress(),
    hostname: local ? `${local}.local` : hostname(),
    port: SYNC_PORT,
    token: pairing().token,
    name: scutil('ComputerName') ?? hostname(),
  };
}

// MARK: servers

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
      // PageOS (the reading app) on this Mac: its library and book files (mac/reading.ts).
      const reading = await readingApi(req, url, {
        data: DATA,
        raw: syncDb,
        db: () => asyncDb(syncDb()),
        schema: schemaVersion,
      });
      if (reading) return reading;
      if (url.pathname === '/api/status') {
        return Response.json({ ok: true, app: 'focus-protocol', data: DATA });
      }
      if (url.pathname === '/api/pair') return Response.json(pairCode());
      if (url.pathname === '/api/unlink' && req.method === 'POST') {
        await unlinkPhone();
        return Response.json({ ok: true });
      }
      if (url.pathname === '/api/save' && req.method === 'POST') {
        return Response.json(saveDownload(url.searchParams.get('name') ?? '', await req.text()));
      }
      if (url.pathname === '/api/reveal' && req.method === 'POST') {
        const { path } = (await req.json()) as { path?: string };
        if (path && path.startsWith(DOWNLOADS + '/') && existsSync(path)) {
          Bun.spawn(['open', '-R', path]);
          return Response.json({ ok: true });
        }
        return Response.json({ ok: false }, { status: 400 });
      }
      if (url.pathname === '/api/sync/progress') {
        const raw = syncDb();
        const state = (key: string) => {
          try {
            const row = raw.query('SELECT value FROM sync_state WHERE key = ?').get(key) as {
              value: string;
            } | null;
            return Number(row?.value ?? 0) || null;
          } catch {
            return null; // before the app's first start made the tables
          }
        };
        // Changes from the phone: the window reloads its data when this moves.
        let stamp = 0;
        try {
          stamp =
            (
              raw.query("SELECT max(seq) AS s FROM sync_change WHERE origin = 'peer'").get() as {
                s: number | null;
              }
            ).s ?? 0;
        } catch {
          // before the first start
        }
        let phoneName: string | null = null;
        try {
          phoneName =
            (
              raw.query("SELECT value FROM sync_state WHERE key = 'phoneName'").get() as {
                value: string;
              } | null
            )?.value ?? null;
        } catch {
          // before the first start
        }
        return Response.json({
          progress: progress(),
          lastPhoneSync: state('lastPhoneSync'),
          lastFullSync: state('lastFullSync'),
          phoneLinkedAt: state('phoneLinkedAt'),
          phoneName,
          stamp,
        });
      }
      if (url.pathname === '/api/pair.svg') {
        const svg = await QRCode.toString(JSON.stringify(pairCode()), {
          type: 'svg',
          margin: 2,
          color: { dark: '#000000', light: '#FFFFFF' },
        });
        return new Response(svg, { headers: { 'Content-Type': 'image/svg+xml' } });
      }
      if (url.pathname === '/api/media' && req.method === 'POST') {
        return Response.json(activity().media((await req.json()) as Media));
      }
      if (url.pathname === '/api/activity' && req.method === 'POST') {
        try {
          return Response.json(activity().handle((await req.json()) as Activity));
        } catch (error) {
          console.log(`Activity failed: ${String(error)}`);
          return Response.json({});
        }
      }
      if (url.pathname === '/blocked') {
        const site = url.searchParams.get('site') ?? 'This site';
        const now = Date.now();
        const html = blockPage(site, activity().blocker(), now, activity().blocksToday(now));
        return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      }
      if (url.pathname === '/fonts/serif.ttf' || url.pathname === '/fonts/sans.ttf') {
        const file = url.pathname.endsWith('serif.ttf')
          ? 'InstrumentSerif_400Regular.ttf'
          : 'InstrumentSans_400Regular.ttf';
        return new Response(Bun.file(join(FONTS, file)), {
          headers: { 'Cache-Control': 'max-age=86400' },
        });
      }
      if (url.pathname === '/api/blocker/hits') return Response.json(activity().hits());
      if (url.pathname === '/api/blocker/strict') return Response.json(activity().strict());
      if (url.pathname === '/api/blocker/automation') {
        if (req.method === 'POST') {
          const { id, name, allowed } = (await req.json()) as {
            id: string;
            name: string;
            allowed: boolean;
          };
          activity().automation.set(id, { name, allowed });
          return Response.json({ ok: true });
        }
        const denied = [...activity().automation.values()].filter((b) => !b.allowed);
        return Response.json({ denied: denied.map((b) => b.name) });
      }
      if (url.pathname === '/api/open-automation-settings' && req.method === 'POST') {
        Bun.spawn([
          'open',
          'x-apple.systempreferences:com.apple.preference.security?Privacy_Automation',
        ]);
        return Response.json({ ok: true });
      }
      if (url.pathname === '/api/apps') return Response.json(macApps());
      return new Response(Bun.file(webFile(url.pathname)));
    },
  });
}

const json = (body: unknown, status = 200) => Response.json(body, { status });

const DOWNLOADS = process.env.FP_DOWNLOADS_DIR ?? join(homedir(), 'Downloads');

/** An export from the window, saved in ~/Downloads; a name taken gets " 2", " 3"… */
export function saveDownload(name: string, text: string) {
  const clean = name
    .replace(/[^A-Za-z0-9._ -]/g, '')
    .replace(/^\.+/, '')
    .slice(0, 120);
  if (!clean) return { ok: false, error: 'No file name' };
  mkdirSync(DOWNLOADS, { recursive: true });
  const dot = clean.lastIndexOf('.');
  const [stem, ext] = dot > 0 ? [clean.slice(0, dot), clean.slice(dot)] : [clean, ''];
  let path = join(DOWNLOADS, clean);
  for (let n = 2; existsSync(path); n++) path = join(DOWNLOADS, `${stem} ${n}${ext}`);
  writeFileSync(path, text);
  return { ok: true, path };
}

/**
 * The phone's sync as the Mac sees it, for the window's progress bar: the size the phone
 * announced (/sync/hello) and how much has gone each way since.
 */
type Session = { done: number; total: number; full: boolean; at: number };
let session: Session | null = null;
const SESSION_STALE_MS = 20_000;

function progress(now = Date.now()) {
  if (!session || session.done >= session.total || now - session.at > SESSION_STALE_MS) return null;
  return { done: session.done, total: session.total, full: session.full };
}

function moved(count: number) {
  if (session) session = { ...session, done: session.done + count, at: Date.now() };
}

/** JSON, gzipped when the phone takes it (pulls of thousands of rows). */
function packedJson(req: Request, body: unknown) {
  const text = JSON.stringify(body);
  if (text.length < 1024 || !/gzip/.test(req.headers.get('accept-encoding') ?? '')) {
    return new Response(text, { headers: { 'content-type': 'application/json' } });
  }
  return new Response(Bun.gzipSync(text), {
    headers: { 'content-type': 'application/json', 'content-encoding': 'gzip' },
  });
}

/** The phone's side of sync, on the Wi-Fi. Every request carries the pairing token. */
export function startSyncServer(port = SYNC_PORT) {
  return Bun.serve({
    hostname: '0.0.0.0',
    port,
    async fetch(req) {
      const url = new URL(req.url);
      if (req.headers.get('authorization') !== `Bearer ${pairing().token}`) {
        return json({ ok: false, error: 'not paired' }, 401);
      }
      // The phone's blocker service asks for the blocker state every minute, without the app (so
      // a pass ended here reaches it at once). Its JSON doesn't depend on the schema.
      if (url.pathname === '/sync/blocker') {
        const row = syncDb().query("SELECT value FROM settings WHERE key = 'blocker'").get() as {
          value: string;
        } | null;
        return json({ ok: true, state: row?.value ?? null });
      }
      // Book files for PageOS (the reading app), by SHA-256: they don't depend on the schema.
      if (url.pathname === '/sync/reading/files') {
        return json({ ok: true, hashes: bookHashes(DATA) });
      }
      if (url.pathname === '/sync/reading/file') return bookFile(req, url, DATA);
      const schema = schemaVersion();
      if (schema < 20)
        return json({ ok: false, error: 'Open Focus Protocol on the Mac once' }, 503);
      const phoneSchema = Number(req.headers.get('x-schema') ?? 0);
      if (phoneSchema !== schema) {
        return json(
          { ok: false, error: `Update the app: phone schema ${phoneSchema}, Mac ${schema}` },
          409,
        );
      }
      const db = asyncDb(syncDb());
      try {
        if (url.pathname === '/sync/hello') {
          // The phone says how much it will push; the Mac counts what it will pull.
          const since = Number(url.searchParams.get('since') ?? 0);
          const pending = await countPending(db, since);
          const push = Number(url.searchParams.get('push') ?? 0);
          const full = url.searchParams.get('full') === '1';
          session = { done: 0, total: pending + push, full, at: Date.now() };
          // A quiet sync is this one request: it counts as the phone having synced.
          await setState(db, 'lastPhoneSync', String(Date.now()));
          // The linked phone, for the Mac's device list (like WhatsApp's linked devices).
          const device = req.headers.get('x-device');
          if (device) await setState(db, 'phoneName', device.slice(0, 60));
          if (!(await getState(db, 'phoneLinkedAt'))) {
            await setState(db, 'phoneLinkedAt', String(Date.now()));
          }
          return json({ ok: true, app: 'focus-protocol', name: pairCode().name, schema, pending });
        }
        if (url.pathname === '/sync/done' && req.method === 'POST') {
          const { full } = (await req.json().catch(() => ({}))) as { full?: boolean };
          if (session) session = { ...session, done: session.total, at: Date.now() };
          await setState(db, 'lastPhoneSync', String(Date.now()));
          if (full) await setState(db, 'lastFullSync', String(Date.now()));
          return json({ ok: true });
        }
        if (url.pathname === '/sync/pull') {
          const since = Number(url.searchParams.get('since') ?? 0);
          const limit = Math.min(5000, Number(url.searchParams.get('limit') ?? 2000));
          const batch = await collect(db, since, limit);
          await setState(db, 'lastPhoneSync', String(Date.now()));
          moved(batch.changes.length);
          if (url.searchParams.get('wire') === '2') {
            const { changes, ...rest } = batch;
            return packedJson(req, { ok: true, ...rest, ...pack(changes) });
          }
          return json({ ok: true, ...batch });
        }
        if (url.pathname === '/sync/push' && req.method === 'POST') {
          // v2 runs from a current phone, v1's list from an older one.
          const changes = readChanges((await req.json()) as Parameters<typeof readChanges>[0]);
          moved(changes.length);
          const raw = syncDb();
          raw.exec('BEGIN IMMEDIATE');
          try {
            const result = await apply(db, changes);
            raw.exec('COMMIT');
            await setState(db, 'lastPhoneSync', String(Date.now()));
            if (result.applied || result.skipped) {
              console.log(
                `↓ ${result.applied} changes from the phone` +
                  (result.skipped
                    ? ` (${result.skipped} older than the Mac's, kept the Mac's)`
                    : ''),
              );
            }
            return json({ ok: true, ...result });
          } catch (error) {
            raw.exec('ROLLBACK');
            throw error;
          }
        }
        if (url.pathname === '/sync/status') {
          return json({
            ok: true,
            lastPhoneSync: Number((await getState(db, 'lastPhoneSync')) ?? 0),
          });
        }
        return json({ ok: false, error: 'not found' }, 404);
      } catch (error) {
        const message = String((error as Error).message ?? error);
        console.log(`Sync failed: ${message}`);
        return json({ ok: false, error: message }, 500);
      }
    },
  });
}

if (import.meta.main) {
  const server = startServer();
  console.log(`Listening on http://127.0.0.1:${server.port} · data in ${DATA}`);
  try {
    database(MAIN_DB);
    const sync = startSyncServer();
    console.log(`Sync on ${lanAddress() ?? '0.0.0.0'}:${sync.port}`);
  } catch (error) {
    console.log(`Sync server failed to start: ${String(error)}`);
  }
}
