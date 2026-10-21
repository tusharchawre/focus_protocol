import { describe, expect, test } from 'bun:test';

import { testDb } from '../testing/test-db';
import { loadJunkReasons, reasonInForce, setJunkReason } from './reasons';

const DAY = '2026-10-15';
const END = 1_000;
const pick = (reason: 'work' | 'groggy' | 'bored' | null, now: number) => ({
  day: DAY,
  reason,
  junkAt: 10,
  app: 'com.instagram.android',
  dayEnd: END,
  now,
});

describe('First Junk reasons', () => {
  test('the latest answer before the day ends wins; null clears it', async () => {
    const { db } = await testDb();
    await setJunkReason(db, pick('groggy', 100));
    await setJunkReason(db, pick('work', 200));
    expect(reasonInForce(await loadJunkReasons(db, DAY, DAY), DAY, END)).toBe('work');
    await setJunkReason(db, pick(null, 300));
    expect(reasonInForce(await loadJunkReasons(db, DAY, DAY), DAY, END)).toBeNull();
    // Every change is kept (append-only).
    expect((await loadJunkReasons(db, DAY, DAY)).map((r) => r.reason)).toEqual([
      'groggy',
      'work',
      null,
    ]);
  });

  test('refused once the day is over, and a late row never counts', async () => {
    const { db, raw } = await testDb();
    await setJunkReason(db, pick('bored', 100));
    expect(await setJunkReason(db, pick('work', END))).toBe(false);
    // Written past the end anyway (another clock): ignored.
    raw.exec(
      `INSERT INTO first_junk_reason (day, reason, junk_at, app, created_at)
       VALUES ('${DAY}', 'work', 10, 'a', ${END + 5})`,
    );
    expect(reasonInForce(await loadJunkReasons(db, DAY, DAY), DAY, END)).toBe('bored');
  });
});
