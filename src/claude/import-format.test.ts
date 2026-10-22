import { describe, expect, test } from 'bun:test';

import { daysMask, describeItem, FORMAT_EXAMPLE, parseImport } from './import-format';

const reply = (json: string, info = 'focus-import v1') =>
  `Here's what I'd change.\n\n\`\`\`${info}\n${json}\n\`\`\`\n\nGood luck this week.`;

describe('focus-import v1', () => {
  test('the example shown in every export parses', () => {
    const result = parseImport(FORMAT_EXAMPLE);
    expect(result.ok).toBe(true);
    if (result.ok)
      expect(result.items.map((i) => i.type)).toEqual([
        'learning',
        'rule',
        'habit',
        'habit',
        'quota',
        'archive',
      ]);
  });

  test('text outside the block is ignored', () => {
    const result = parseImport(
      reply('{"items":[{"type":"rule","text":"  No Brave before 13:00 "}]}'),
    );
    expect(result).toEqual({
      ok: true,
      items: [{ type: 'rule', text: 'No Brave before 13:00' }],
      note: null,
    });
  });

  test('a wrong version, two blocks, no block or bad JSON is an error', () => {
    expect(parseImport(reply('{"items":[]}', 'focus-import v2'))).toMatchObject({ ok: false });
    expect(parseImport('just text')).toMatchObject({ ok: false });
    expect(parseImport(reply('{"items":[}'))).toMatchObject({ ok: false });
    const two =
      reply('{"items":[{"type":"rule","text":"a"}]}') +
      reply('{"items":[{"type":"rule","text":"b"}]}');
    expect(parseImport(two)).toMatchObject({ ok: false });
  });

  test('one malformed item rejects the whole reply, naming it', () => {
    const result = parseImport(
      reply(
        '{"items":[{"type":"rule","text":"ok"},{"type":"habit","name":"Run","kind":"timed","category":"growth"}]}',
      ),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors[0]).toContain('Item 2');
  });

  test('habit schedules: days or times a week; every day by default', () => {
    const result = parseImport(
      reply(
        '{"items":[{"type":"habit","name":"A","kind":"check","category":"growth"},' +
          '{"type":"habit","name":"B","kind":"count","category":"growth","quota":10,"unit":"pages","schedule":{"days":["Monday","fri"]}}]}',
      ),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const [a, b] = result.items;
    expect(a).toMatchObject({
      schedule: { days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] },
      quota: null,
    });
    expect(b).toMatchObject({ schedule: { days: ['mon', 'fri'] }, unit: 'pages' });
    expect(daysMask(['mon', 'fri'])).toBe(0b0010001);
    expect(describeItem(b).text).toBe('B · 10 pages · growth · mon fri');
  });

  test('quota dates are checked', () => {
    expect(
      parseImport(
        reply('{"items":[{"type":"quota","habit":"Reading","quota":20,"from":"next week"}]}'),
      ),
    ).toMatchObject({ ok: false });
    expect(
      parseImport(reply('{"items":[{"type":"quota","habit":"Reading","quota":20}]}')),
    ).toMatchObject({
      ok: true,
      items: [{ type: 'quota', habit: 'Reading', quota: 20, from: null }],
    });
  });
});
