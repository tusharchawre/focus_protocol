import { describe, expect, test } from 'bun:test';

import { EVERY_DAY, type Habit } from '@/habits/model';
import type { JournalItem } from '@/journal/model';

import { buildExport, type ExportInput } from './export';
import { parseImport } from './import-format';

let id = 1;
const habit = (h: Partial<Habit>): Habit => ({
  id: id++,
  name: 'Reading',
  type: 'timed',
  category: 'growth',
  pillar: null,
  routineId: null,
  sortOrder: 0,
  schedule: { kind: 'days', days: EVERY_DAY },
  quota: 30,
  whenThen: null,
  unit: null,
  checkAt: null,
  autoCheck: null,
  isFocus: false,
  archived: false,
  createdDay: '2026-10-01',
  ...h,
});
const entry = (type: JournalItem['type'], text: string, day: string): JournalItem => ({
  key: `${type}:${text}`,
  type,
  text,
  ts: Date.parse(`${day}T10:00:00Z`),
  day,
  origin: null,
  editable: true,
  rootId: 1,
  alsoDataDrop: false,
  meta: null,
});

function input(extra: Partial<ExportInput> = {}): ExportInput {
  const reading = habit({ name: 'Reading' });
  const water = habit({ name: 'Water', type: 'check', category: 'maintenance', quota: null });
  const noJunk = habit({ name: 'No Junk until work', type: 'avoid', quota: null });
  return {
    from: '2026-10-19',
    to: '2026-10-21',
    today: '2026-10-21',
    madeAt: '21 Oct 2026, 21:40',
    name: 'Tushar',
    habits: [reading, water, noJunk],
    changes: [],
    totals: new Map([
      [
        reading.id,
        new Map([
          ['2026-10-19', 30],
          ['2026-10-20', 10],
        ]),
      ],
      [
        water.id,
        new Map([
          ['2026-10-19', 1],
          ['2026-10-21', 1],
        ]),
      ],
      [
        noJunk.id,
        new Map([
          ['2026-10-19', 1],
          ['2026-10-20', -1],
        ]),
      ],
    ]),
    marked: new Map([['2026-10-21', 'sick']]),
    entries: [
      entry('rule', 'Phone charges outside the bedroom', '2026-10-02'),
      entry('purpose', 'Build things that matter', '2026-10-01'),
      entry('learning', 'Walk first, work goes better', '2026-10-20'),
      entry('learning', 'An old one outside the range', '2026-10-05'),
    ],
    drops: [],
    stats: null,
    clock: (ts) => new Date(ts).toISOString().slice(11, 16),
    appName: (a) => a,
    ...extra,
  };
}

describe('export for Claude', () => {
  const md = buildExport(input());

  test('opens with what to do and a reply format the app can read back', () => {
    expect(md).toContain('## For Claude');
    const fenced = md.slice(md.indexOf('```focus-import v1'));
    expect(parseImport(fenced).ok).toBe(true);
  });

  test('rules carry forward whatever the range; the journal keeps to it', () => {
    expect(md).toContain('- Phone charges outside the bedroom _(since 2026-10-02)_');
    expect(md).toContain('## Purpose\n\nBuild things that matter');
    expect(md).toContain('Walk first, work goes better');
    expect(md).not.toContain('An old one outside the range');
  });

  test('habits over the range, sick days left out of what was asked', () => {
    expect(md).toContain('| Reading | timed | growth | 30m | every day | 40m of 1h |');
    expect(md).toContain('| Water | check | maintenance | – | every day | 1 of 2 days |');
    expect(md).toContain(
      '| No Junk until work | avoid | protocol | – | every day | 1 kept · 1 missed |',
    );
  });

  test('one row per day, newest first, marked days named', () => {
    const days = md.slice(md.indexOf('## Days'), md.indexOf('## Journal'));
    expect(days.indexOf('2026-10-21')).toBeLessThan(days.indexOf('2026-10-19'));
    expect(days).toContain('| 2026-10-21 | sick |');
    expect(days).toContain('| 2026-10-19 |  | 2/2 | 1 kept · 0 missed |');
  });
});
