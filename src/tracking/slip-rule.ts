// The Slip rule: whether a first Junk came before work was done. Its cases are in
// slip-cases.json (slip-rule.test.ts).

const MINUTE = 60_000;

/** A focus session as the rule needs it: when it ended, how many minutes it counts. */
export type FocusSpan = { end: number; minutes: number };

/**
 * Whether a first Junk starting at `junkStart` is a Slip. With any focus that day: Slip unless
 * focus that ended before it reaches `focusMinutesBeforeChill`. With none: Slip if it came
 * sooner than `earnedAfterWakeMin` after waking.
 */
export function wouldSlip({
  junkStart,
  wakeAt,
  focus,
  focusMinutesBeforeChill,
  earnedAfterWakeMin,
}: {
  junkStart: number;
  wakeAt: number;
  focus: FocusSpan[];
  focusMinutesBeforeChill: number;
  earnedAfterWakeMin: number;
}): boolean {
  if (focus.length === 0) return junkStart < wakeAt + earnedAfterWakeMin * MINUTE;
  const before = focus.filter((f) => f.end <= junkStart).reduce((sum, f) => sum + f.minutes, 0);
  return before < focusMinutesBeforeChill;
}
