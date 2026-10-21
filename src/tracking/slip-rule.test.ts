import { describe, expect, test } from 'bun:test';

import { defaultSettings } from '@/settings/model';

import cases from '../../modules/usage-tracker/slip-cases.json';
import { wakeFor } from './derive';
import { type NudgeInput, nudgeDecision, wouldSlip } from './slip-rule';
import type { TrackingEvent } from './types';

// The same file is read by the Kotlin tests (SlipRuleTest.kt): passing both means the phone's
// watcher and the app judge a First Junk the same way.

describe('Slip rule (shared with Kotlin)', () => {
  for (const c of cases.wouldSlip) {
    test(c.name, () => {
      expect(wouldSlip(c)).toBe(c.expected);
    });
  }
});

describe('nudge decision (shared with Kotlin)', () => {
  for (const c of cases.nudgeDecision) {
    test(c.name, () => {
      expect(nudgeDecision(c.input as NudgeInput)).toBe(c.expected);
    });
  }

  test('fires at most once a day: once decided, it idles', () => {
    const slipCase = cases.nudgeDecision.find((c) => c.expected === 'slip')!;
    const input = slipCase.input as NudgeInput;
    expect(nudgeDecision(input)).toBe('slip');
    expect(nudgeDecision({ ...input, decided: true })).toBe('idle');
  });

  test('never fires on an Earned First Junk', () => {
    for (const c of cases.nudgeDecision.filter((c) => c.expected === 'earned')) {
      expect(nudgeDecision(c.input as NudgeInput)).not.toBe('slip');
    }
  });
});

describe('wake (shared with Kotlin WakeRule)', () => {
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
