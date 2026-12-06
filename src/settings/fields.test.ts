import { describe, expect, test } from 'bun:test';

import { clampNumber, cleanText, FIELD_GROUPS, formatField, shiftTime, validRange } from './fields';
import { defaultSettings, type SettingKey } from './model';

describe('settings fields', () => {
  test('every field is a real setting, listed once', () => {
    const keys = FIELD_GROUPS.flatMap((g) => g.fields.map((f) => f.key));
    const settings = defaultSettings();
    for (const key of keys) expect(key in settings).toBe(true);
    expect(new Set(keys).size).toBe(keys.length);
  });

  test('every user-facing setting is editable (app state is not)', () => {
    const editable = new Set<SettingKey>(FIELD_GROUPS.flatMap((g) => g.fields.map((f) => f.key)));
    const appState: SettingKey[] = [
      'restSuggestDismissedDay',
      'retroPromptDismissedDay',
      'trackingLastSync',
      'unconfirmedFromDay',
      // Picked from the habits in Settings › PageOS, not a field.
      'pageosHabitId',
    ];
    const missing = (Object.keys(defaultSettings()) as SettingKey[]).filter(
      (k) => !editable.has(k) && !appState.includes(k),
    );
    expect(missing).toEqual([]);
  });

  test('defaults sit inside their bounds and on their step', () => {
    const s = defaultSettings();
    for (const field of FIELD_GROUPS.flatMap((g) => g.fields)) {
      if (field.kind !== 'minutes' && field.kind !== 'hours' && field.kind !== 'count') continue;
      expect(clampNumber(s[field.key], field)).toBe(s[field.key]);
    }
  });

  test('numbers clamp to bounds and snap to the step', () => {
    const f = { min: 5, max: 60, step: 5 };
    expect(clampNumber(62, f)).toBe(60);
    expect(clampNumber(0, f)).toBe(5);
    expect(clampNumber(22, f)).toBe(20);
  });

  test('times wrap round midnight', () => {
    expect(shiftTime('23:30', 60)).toBe('00:30');
    expect(shiftTime('00:05', -15)).toBe('23:50');
    expect(shiftTime('4:00', 5)).toBe('04:05');
  });

  test('a range needs some length; text is trimmed and capped', () => {
    expect(validRange({ start: '12:00', end: '12:00' })).toBe(false);
    expect(validRange({ start: '23:00', end: '02:00' })).toBe(true);
    expect(cleanText('  Hey   there  ', 30)).toBe('Hey there');
    expect(cleanText('x'.repeat(40), 30)).toHaveLength(30);
  });

  test('rows show values the way the app writes them', () => {
    const s = { ...defaultSettings(), name: '', weekStartsOn: 1 as const };
    const field = (key: SettingKey) =>
      FIELD_GROUPS.flatMap((g) => g.fields).find((f) => f.key === key)!;
    expect(formatField(field('name'), s)).toBe('—');
    expect(formatField(field('dayBoundaryHour'), s)).toBe('04:00');
    expect(formatField(field('weekStartsOn'), s)).toBe('Monday');
    expect(formatField(field('priceLabsBlock'), s)).toBe('12:00–18:00');
    expect(formatField(field('earnedAfterWakeMin'), s)).toBe('2h');
  });
});
