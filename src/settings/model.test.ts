import { expect, test } from 'bun:test';

import { defaultSettings, sameForDerivation, sameSettings } from './model';

test('a sync writing its bookkeeping is not a settings change', () => {
  const a = defaultSettings();
  const b = { ...a, trackingLastSync: { phone: 123 } };
  expect(sameSettings(a, b)).toBe(true);
});

test('a real change is', () => {
  const a = defaultSettings();
  expect(sameSettings(a, { ...a, wakeTarget: '10:00' })).toBe(false);
  expect(sameSettings(a, { ...a, sleepWindow: { start: '00:00', end: '09:00' } })).toBe(false);
  expect(sameSettings(a, { ...a, retroPromptDismissedDay: '2026-10-15' })).toBe(false);
});

test('sameForDerivation ignores app state, catches tracking changes', () => {
  const a = defaultSettings();
  expect(sameForDerivation(a, { ...a, reviewChoices: { '2026-10-12': 'applied' } })).toBe(true);
  expect(sameForDerivation(a, { ...a, restSuggestDismissedDay: '2026-10-16' })).toBe(true);
  expect(sameForDerivation(a, { ...a, unconfirmedMinMin: 15 })).toBe(false);
  expect(sameForDerivation(a, { ...a, sleepWindow: { start: '00:00', end: '09:00' } })).toBe(false);
});
