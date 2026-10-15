package expo.modules.usagetracker

// The Slip rule and the nudge decision, mirrored line for line from src/tracking/slip-rule.ts.
// Both are tested against modules/usage-tracker/slip-cases.json (SlipRuleTest here,
// slip-rule.test.ts in JS), so the watcher and the app always judge a First Junk the same way.

private const val MINUTE_MS = 60_000L

/** A focus session as the rule needs it: when it ended, how many minutes it counts. */
data class FocusSpan(val end: Long, val minutes: Int)

/** A time range inside the day, e.g. the Free block. */
data class Block(val start: Long, val end: Long)

enum class NudgeDecision {
  /** Not now: keep watching (not Junk, under the grace, Tail, Free block, a call). */
  WAIT,
  /** Nothing more to do today (decided, fired, or not a judged day). */
  IDLE,
  /** This is First Junk and it's Earned: note it quietly, then idle. */
  EARNED,
  /** This is First Junk and it's a Slip: nudge once, then idle. */
  SLIP,
}

data class NudgeInput(
  val now: Long,
  val isJunk: Boolean,
  val isBrowser: Boolean,
  /** Start of the session of the app in front (same app, gaps under a minute). */
  val sessionStart: Long,
  val graceMin: Int,
  val dayStart: Long,
  val dayEnd: Long,
  /** Waking, when the app has worked it out; else [assumedWakeAt] stands in. */
  val wakeAt: Long?,
  val assumedWakeAt: Long,
  val freeBlocks: List<Block>,
  val inCall: Boolean,
  /** normal, sick, leave or rest. */
  val dayType: String,
  val decided: Boolean,
  val focus: List<FocusSpan>,
  val focusMinutesBeforeChill: Int,
  val earnedAfterWakeMin: Int,
)

object SlipRule {
  /**
   * Whether a first Junk starting at [junkStart] is a Slip. With any focus that day: Slip unless
   * focus that ended before it reaches [focusMinutesBeforeChill]. With none: Slip if it came
   * sooner than [earnedAfterWakeMin] after waking.
   */
  fun wouldSlip(
    junkStart: Long,
    wakeAt: Long,
    focus: List<FocusSpan>,
    focusMinutesBeforeChill: Int,
    earnedAfterWakeMin: Int,
  ): Boolean {
    if (focus.isEmpty()) return junkStart < wakeAt + earnedAfterWakeMin * MINUTE_MS
    val before = focus.filter { it.end <= junkStart }.sumOf { it.minutes }
    return before < focusMinutesBeforeChill
  }

  /**
   * What to do with the app in front right now. Fires at most once a day, only on a Slip, never
   * on Tail, in the Free block, during a call, or on a sick, leave or rest day.
   */
  fun decide(i: NudgeInput): NudgeDecision {
    if (i.dayType != "normal" || i.decided) return NudgeDecision.IDLE
    if (!i.isJunk || i.inCall) return NudgeDecision.WAIT
    // A use that began before the day (3:59 AM) belongs to yesterday.
    if (i.sessionStart < i.dayStart || i.sessionStart >= i.dayEnd) return NudgeDecision.WAIT
    if (i.isBrowser && i.now - i.sessionStart < i.graceMin * MINUTE_MS) return NudgeDecision.WAIT
    val wakeAt = i.wakeAt ?: i.assumedWakeAt
    // Tail: Junk before waking is never First Junk.
    if (i.sessionStart < wakeAt) return NudgeDecision.WAIT
    if (i.freeBlocks.any { i.sessionStart >= it.start && i.sessionStart < it.end }) {
      return NudgeDecision.WAIT
    }
    val slip = wouldSlip(
      i.sessionStart, wakeAt, i.focus, i.focusMinutesBeforeChill, i.earnedAfterWakeMin,
    )
    return if (slip) NudgeDecision.SLIP else NudgeDecision.EARNED
  }
}
