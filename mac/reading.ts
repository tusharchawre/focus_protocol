// PageOS (the reading app) on the Mac. PageOS for Mac talks to this server on the loopback
// (/api/reading/*); the phone sends and fetches book files over the Wi-Fi (/sync/reading/*).
// Rows ride the normal sync in the reading_* tables (src/sync/reading.ts); book files, named by
// their SHA-256, live in <data>/books.
import type { Database } from 'bun:sqlite';
import { existsSync, mkdirSync, readdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';

import type { SyncDb } from '../src/sync/changes';
import {
  isFileHash,
  mergeFromPageos,
  type ReadingPayload,
  readingOptions,
  readingSince,
} from '../src/sync/reading';

export type ReadingDeps = {
  data: string;
  raw: () => Database;
  db: () => SyncDb;
  schema: () => number;
};

const json = (body: unknown, status = 200) => Response.json(body, { status });

function booksDir(data: string) {
  const dir = join(data, 'books');
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** The hashes of the book files kept here. */
export function bookHashes(data: string): string[] {
  return readdirSync(booksDir(data))
    .filter((f) => f.endsWith('.epub'))
    .map((f) => f.slice(0, -5))
    .filter(isFileHash);
}

/** GET a book file, or PUT one (kept only if its SHA-256 is the hash it was sent as). */
export async function bookFile(req: Request, url: URL, data: string): Promise<Response> {
  const hash = url.searchParams.get('hash') ?? '';
  if (!isFileHash(hash)) return json({ ok: false, error: 'bad hash' }, 400);
  const path = join(booksDir(data), `${hash}.epub`);
  if (req.method === 'GET') {
    if (!existsSync(path)) return json({ ok: false, error: 'no such book' }, 404);
    return new Response(Bun.file(path), { headers: { 'content-type': 'application/epub+zip' } });
  }
  if (req.method !== 'PUT') return json({ ok: false, error: 'method' }, 405);
  if (existsSync(path)) return json({ ok: true, kept: true });
  const bytes = new Uint8Array(await req.arrayBuffer());
  const got = new Bun.CryptoHasher('sha256').update(bytes).digest('hex');
  if (got !== hash) return json({ ok: false, error: 'hash mismatch' }, 422);
  const temp = `${path}.part`;
  await Bun.write(temp, bytes);
  renameSync(temp, path);
  return json({ ok: true });
}

/** The loopback routes for PageOS on this Mac; null for any other path. */
export async function readingApi(req: Request, url: URL, deps: ReadingDeps): Promise<Response | null> {
  if (!url.pathname.startsWith('/api/reading/')) return null;
  const route = url.pathname.slice('/api/reading/'.length);
  if (route === 'files') return json({ ok: true, hashes: bookHashes(deps.data) });
  if (route === 'file') return bookFile(req, url, deps.data);
  if (deps.schema() < 22) {
    return json({ ok: false, error: 'Open Focus Protocol on the Mac once (it updates its data)' }, 503);
  }
  if (route === 'push' && req.method === 'POST') {
    const payload = (await req.json()) as ReadingPayload;
    const raw = deps.raw();
    raw.exec('BEGIN IMMEDIATE');
    try {
      const db = deps.db();
      const result = await mergeFromPageos(db, payload, await readingOptions(db));
      raw.exec('COMMIT');
      if (result.applied) {
        console.log(
          `📖 ${result.applied} changes from PageOS` +
            (result.logged ? ` (${result.logged} reading sessions added to the habit)` : ''),
        );
      }
      return json({ ok: true, ...result });
    } catch (error) {
      raw.exec('ROLLBACK');
      return json({ ok: false, error: String((error as Error).message ?? error) }, 500);
    }
  }
  if (route === 'pull') {
    const since = Number(url.searchParams.get('since') ?? 0);
    const { next, payload } = await readingSince(deps.db(), since);
    return json({ ok: true, next, payload, hashes: bookHashes(deps.data) });
  }
  return json({ ok: false, error: 'not found' }, 404);
}
