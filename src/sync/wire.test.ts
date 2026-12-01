import { describe, expect, test } from 'bun:test';

import type { Change } from './changes';
import { pack, readChanges, unpack } from './wire';

const changes: Change[] = [
  { tbl: 'habit', rid: '1', op: 'up', at: 5, row: { id: 1, name: 'Gym', target: null } },
  { tbl: 'habit', rid: '2', op: 'del', at: 6 },
  { tbl: 'habit', rid: '3', op: 'up', at: 7, row: { id: 3, name: 'Reading', target: 30 } },
  { tbl: 'habit_log', rid: '9', op: 'up', at: 8, row: { id: 9, habit_id: 1, value: 1 } },
  { tbl: 'habit', rid: '4', op: 'up', at: 9, row: { id: 4, name: 'Music', target: 45 } },
];

describe('wire v2', () => {
  test('round-trips in order, one run per stretch of a table', () => {
    const packed = pack(changes);
    expect(packed.runs.map((r) => r.tbl)).toEqual(['habit', 'habit_log', 'habit']);
    expect(packed.runs[0].cols).toEqual(['id', 'name', 'target']);
    expect(packed.runs[0].rows[1]).toEqual(['2', 6, 0]);
    expect(unpack(JSON.parse(JSON.stringify(packed)))).toEqual(changes);
  });

  test('a run that starts with a delete takes the columns of the next row', () => {
    const list: Change[] = [changes[1], changes[0]];
    expect(unpack(pack(list))).toEqual(list);
  });

  test('different columns start a new run', () => {
    const list: Change[] = [
      { tbl: 'settings', rid: 'a', op: 'up', at: 1, row: { key: 'a', value: '1' } },
      { tbl: 'settings', rid: 'b', op: 'up', at: 2, row: { key: 'b', value: '2', extra: 3 } },
    ];
    expect(pack(list).runs).toHaveLength(2);
    expect(unpack(pack(list))).toEqual(list);
  });

  test('reads v1 bodies too', () => {
    expect(readChanges({ changes })).toEqual(changes);
    expect(readChanges(pack(changes))).toEqual(changes);
  });

  test('is smaller than v1', () => {
    const many: Change[] = Array.from({ length: 500 }, (_, i) => ({
      tbl: 'device_event',
      rid: String(i),
      op: 'up',
      at: 1_700_000_000_000 + i,
      row: { id: i, device: 'phone', kind: 'app_fg', app: 'com.instagram.android', ts: 1 + i },
    }));
    const v1 = JSON.stringify({ changes: many }).length;
    const v2 = JSON.stringify(pack(many)).length;
    expect(v2).toBeLessThan(v1 * 0.6);
  });
});
