import { describe, expect, test } from 'bun:test';

import { defaultSettings } from '@/settings/model';

import { wakeFor } from './derive';
import cases from './slip-cases.json';
import { wouldSlip } from './slip-rule';
import type { TrackingEvent } from './types';

describe('Slip rule', () => {
  for (const c of cases.wouldSlip) {
    test(c.name, () => {
      expect(wouldSlip(c)).toBe(c.expected);
    });
  }
});

describe('wake', () => {
  for (const c of cases.wake) {
    test(c.name, () => {
      const settings = { ...defaultSettings(), timeZone: c.timeZone, ...c.settings };
      const wake = wakeFor(
        {
          day: c.day,
          config: { boundaryHour: c.boundaryHour, timeZone: c.timeZone },
          events: c.events as TrackingEvent[],
          rules: new Map(),
          focus: [],
          now: c.now,
        },
        settings,
      );
      expect({ status: wake.status, at: 'at' in wake ? wake.at : null }).toEqual(c.expected);
    });
  }
});
