import { describe, expect, test } from 'bun:test';

import {
  checkDrops,
  reasonDrops,
  countByType,
  type EntryRow,
  filterJournal,
  groupByDay,
  problemCard,
  sessionDrops,
  standingEntries,
} from './model';

const row = (over: Partial<EntryRow> & { id: number }): EntryRow => ({
  type: 'rule',
  text: 'x',
  source: 'typed',
  day: '2026-10-16',
  ts: over.id,
  meta: null,
  revisesId: null,
  reversesId: null,
  ...over,
});

describe('journal entries (append-only)', () => {
  test('an edit shows the latest text where the entry was first written', () => {
    const rows = [
      row({ id: 1, text: 'Phone outside the room', ts: 10 }),
      row({ id: 2, text: 'Older', ts: 5 }),
      row({ id: 3, text: 'Phone charges outside the room', ts: 20, revisesId: 1 }),
    ];
    const items = filterJournal(standingEntries(rows), null);
    expect(items.map((i) => [i.key, i.text, i.ts])).toEqual([
      ['entry:1', 'Phone charges outside the room', 10],
      ['entry:2', 'Older', 5],
    ]);
  });

  test('a delete removes the entry and every revision; deleting is final', () => {
    const rows = [
      row({ id: 1, ts: 10 }),
      row({ id: 2, ts: 20, revisesId: 1, text: 'edited' }),
      row({ id: 3, ts: 30, reversesId: 1 }),
    ];
    expect(standingEntries(rows)).toEqual([]);
  });

  test('a recovery Problem shows under Problems and Data drops, once each, never twice', () => {
    const rows = [
      row({ id: 1, type: 'problem', source: 'recovery' }),
      row({ id: 2, type: 'rule' }),
    ];
    const items = standingEntries(rows);
    expect(filterJournal(items, 'problem').map((i) => i.key)).toEqual(['entry:1']);
    expect(filterJournal(items, 'data_drop').map((i) => i.key)).toEqual(['entry:1']);
    expect(filterJournal(items, null)).toHaveLength(2);
    expect(countByType(items)).toMatchObject({ problem: 1, data_drop: 1, rule: 1 });
  });
});

describe('derived data drops', () => {
  test('phone-on checks with a reason become drops; skipped ones do not', () => {
    const drops = checkDrops(
      [
        { id: 1, day: '2026-10-16', ts: 1, app: 'ig', reason: 'groggy', action: 'session' },
        { id: 2, day: '2026-10-16', ts: 2, app: 'ig', reason: null, action: 'continue' },
      ],
      () => 'Instagram',
      () => '13:40',
    );
    expect(drops.map((d) => [d.key, d.text, d.editable])).toEqual([
      ['check:1', 'Groggy · Instagram 13:40 · Started a session', false],
    ]);
  });

  test('sessions with a note or rating become drops', () => {
    const [drop] = sessionDrops(
      [
        {
          id: 4,
          name: 'Reading',
          end: 100,
          minutes: 45,
          energy: 4,
          note: 'Good chapter',
          goal: null,
          goalResult: 'done',
        },
      ],
      () => '2026-10-16',
    );
    expect(drop.text).toBe('Reading 45m · energy 4/5 · goal done · Good chapter');
    expect(drop.key).toBe('session:4');
    const [long] = sessionDrops(
      [
        {
          id: 5,
          name: 'AI course',
          end: 1,
          minutes: 1541,
          energy: 2,
          note: null,
          goal: null,
          goalResult: null,
        },
      ],
      () => '2026-10-16',
    );
    expect(long.text).toBe('AI course 25h 41m · energy 2/5');
    const zero = {
      id: 6,
      name: 'Focus',
      end: 1,
      minutes: 0,
      energy: 4,
      note: null,
      goal: null,
      goalResult: null,
    };
    expect(sessionDrops([zero], () => '2026-10-16')).toEqual([]);
    expect(sessionDrops([{ ...zero, note: 'Phone died' }], () => '2026-10-16')).toHaveLength(1);
  });
});

describe('layout helpers', () => {
  const item = (key: string, day: string, ts: number) =>
    ({
      key,
      day,
      ts,
      type: 'learning',
      text: key,
      origin: null,
      editable: true,
      rootId: 1,
      alsoDataDrop: false,
      meta: null,
    }) as const;

  test('groupByDay: newest day first, newest first within a day', () => {
    const groups = groupByDay([
      item('a', '2026-10-14', 1),
      item('b', '2026-10-16', 5),
      item('c', '2026-10-16', 9),
    ]);
    expect(groups.map((g) => [g.day, g.items.map((i) => i.key)])).toEqual([
      ['2026-10-16', ['c', 'b']],
      ['2026-10-14', ['a']],
    ]);
  });

  test('problemCard reads a recovery Problem', () => {
    const meta = JSON.stringify({
      habitId: 3,
      missedDay: '2026-10-15',
      causes: ['Groggy'],
      causeNote: '',
      fix: 'Phone charges in the hall',
      checks: { longTerm: true, doable: true, satisfying: true },
    });
    expect(
      problemCard({
        text: 'No Junk until work · Slip · 11:40 · Instagram · 1h Junk · Groggy → Phone charges in the hall',
        meta,
      }),
    ).toEqual({
      protocol: 'No Junk until work',
      damage: 'Slip · 11:40 · Instagram · 1h Junk',
      causes: ['Groggy'],
      fix: 'Phone charges in the hall',
      missedDay: '2026-10-15',
    });
    expect(problemCard({ text: 'typed', meta: null })).toBeNull();
  });
});

describe('First Junk reasons as data drops', () => {
  const mark = (
    id: number,
    day: string,
    reason: 'work' | 'groggy' | 'bored' | null,
    createdAt: number,
  ) => ({ id, day, reason, junkAt: 50, app: 'ig', createdAt });
  const end = (day: string) => (day === '2026-10-15' ? 1_000 : 2_000);

  test('one drop a day: the reason that stood at the day end; cleared or late rows none', () => {
    const drops = reasonDrops(
      [
        mark(1, '2026-10-15', 'groggy', 100),
        mark(2, '2026-10-15', 'work', 200),
        // Written after 15 Oct ended: never counts.
        mark(3, '2026-10-15', 'bored', 1_500),
        mark(4, '2026-10-16', 'bored', 1_100),
        mark(5, '2026-10-16', null, 1_200),
      ],
      end,
      () => 'Instagram',
      () => '13:40',
    );
    expect(drops.map((d) => [d.day, d.text, d.origin])).toEqual([
      ['2026-10-15', 'DID WORK FIRST · Instagram 13:40', 'FIRST JUNK'],
    ]);
  });
});
