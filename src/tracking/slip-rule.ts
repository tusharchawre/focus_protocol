// The Slip rule and the nudge decision, written once for JS and mirrored in Kotlin
// (modules/usage-tracker/android/.../SlipRule.kt) so the First-Junk watcher decides on the
// phone, without JS running. Both are tested against the same cases:
// modules/usage-tracker/slip-cases.json.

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

export type NudgeDecision =
  /** Not now: keep watching (not Junk, under the grace, Tail, Free block, a call). */
  | 'wait'
  /** Nothing more to do today (decided, fired, or not a judged day). */
  | 'idle'
  /** This is First Junk and it's Earned: note it quietly, then idle. */
  | 'earned'
  /** This is First Junk and it's a Slip: nudge once, then idle. */
  | 'slip';

export type NudgeInput = {
  now: number;
  /** The app in front, its session start (same app, gaps under a minute) and whether it's Junk. */
  isJunk: boolean;
  isBrowser: boolean;
  sessionStart: number;
  graceMin: number;
  /** The logical day: [dayStart, dayEnd). */
  dayStart: number;
  dayEnd: number;
  /** Waking, when known; else the wake target is assumed and nothing fires before it. */
  wakeAt: number | null;
  assumedWakeAt: number;
  freeBlocks: { start: number; end: number }[];
  inCall: boolean;
  dayType: 'normal' | 'sick' | 'leave' | 'rest';
  /** First Junk already decided today (by JS, or by an earlier decision here). */
  decided: boolean;
  focus: FocusSpan[];
  focusMinutesBeforeChill: number;
  earnedAfterWakeMin: number;
};

/**
 * What the watcher does with the app in front right now. Fires at most once a day, only on a
 * Slip, never on Tail, in the Free block, during a call, or on a sick, leave or rest day.
 */
export function nudgeDecision(i: NudgeInput): NudgeDecision {
  if (i.dayType !== 'normal' || i.decided) return 'idle';
  if (!i.isJunk || i.inCall) return 'wait';
  // A use that began before the day (3:59 AM) belongs to yesterday.
  if (i.sessionStart < i.dayStart || i.sessionStart >= i.dayEnd) return 'wait';
  if (i.isBrowser && i.now - i.sessionStart < i.graceMin * MINUTE) return 'wait';
  const wakeAt = i.wakeAt ?? i.assumedWakeAt;
  // Tail: Junk before waking is never First Junk.
  if (i.sessionStart < wakeAt) return 'wait';
  if (i.freeBlocks.some((b) => i.sessionStart >= b.start && i.sessionStart < b.end)) return 'wait';
  return wouldSlip({
    junkStart: i.sessionStart,
    wakeAt,
    focus: i.focus,
    focusMinutesBeforeChill: i.focusMinutesBeforeChill,
    earnedAfterWakeMin: i.earnedAfterWakeMin,
  })
    ? 'slip'
    : 'earned';
}
