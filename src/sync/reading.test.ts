import { describe, expect, test } from 'bun:test';

import { testDb } from '../db/testing/test-db';
import { chunks, mergeFromPageos, type ReadingPayload, readingOptions, readingSince } from './reading';
import { book, HASH, phoneWithHabit, session } from '../db/testing/reading-fixtures';


describe('PageOS rows in Focus Protocol', () => {
  test('newer wins, deletes are rows, sessions add their pages to the habit once', async () => {
    const db = await phoneWithHabit();
    const options = await readingOptions(db);
    expect(options).toMatchObject({ habitId: 1, day: { boundaryHour: 4, timeZone: 'Asia/Kolkata' } });

    const first: ReadingPayload = {
      books: [book(100)],
      bookmarks: [{ uid: 'm1', fileHash: HASH, locator: '{}', chapterTitle: 'I', createdAt: 5, updatedAt: 100 }],
      highlights: [{ uid: 'h1', fileHash: HASH, locator: '{}', text: 'pond', color: 1, createdAt: 5, updatedAt: 100 }],
      sessions: [session('s1', 12), session('s0', 0)],
    };
    expect(await mergeFromPageos(db, first, options)).toEqual({ applied: 5, logged: 1 });
    expect(await db.getAllAsync('SELECT habit_id, day, value, source FROM habit_log')).toEqual([
      { habit_id: 1, day: '2026-12-02', value: 12, source: 'auto' },
    ]);
    // The same rows again (an echo): nothing changes, no second log.
    expect(await mergeFromPageos(db, first, options)).toEqual({ applied: 0, logged: 0 });

    // An older edit loses; a newer one and a delete win.
    await mergeFromPageos(db, { books: [book(50, { progress: 0.1 })] }, options);
    await mergeFromPageos(
      db,
      {
        books: [book(200, { progress: 0.5 })],
        highlights: [{ uid: 'h1', updatedAt: 200, deleted: 1 }],
      },
      options,
    );
    expect(await db.getFirstAsync('SELECT progress FROM reading_book')).toEqual({ progress: 0.5 });
    expect(await db.getFirstAsync('SELECT file_hash, deleted FROM reading_highlight')).toEqual({
      file_hash: HASH,
      deleted: 1,
    });

    const since = await readingSince(db, 0);
    expect(since.payload.books?.[0]).toMatchObject({ fileHash: HASH, progress: 0.5, updatedAt: 200 });
    expect(since.payload.sessions?.map((s) => s.uid).sort()).toEqual(['s0', 's1']);
    expect((await readingSince(db, since.next)).count).toBe(0);
  });

  test('no habit chosen: rows sync, nothing is logged', async () => {
    const { db } = await testDb();
    const options = await readingOptions(db);
    expect(options.habitId).toBeNull();
    expect(await mergeFromPageos(db, { books: [book(1)], sessions: [session('s1', 9)] }, options)).toEqual({
      applied: 2,
      logged: 0,
    });
  });

  test('calls into PageOS are split, books first', () => {
    const sessions = Array.from({ length: 650 }, (_, i) => session(`s${i}`, 1));
    const parts = chunks({ books: [book(1)], sessions });
    expect(parts.map((p) => [p.books?.length ?? 0, p.sessions?.length ?? 0])).toEqual([
      [1, 299],
      [0, 300],
      [0, 51],
    ]);
  });
});
