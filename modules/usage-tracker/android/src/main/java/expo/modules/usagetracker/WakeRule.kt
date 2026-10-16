package expo.modules.usagetracker

// When the day really started, worked out on the phone when JS hasn't run since the boundary.
// A line-for-line port of nightBefore/wakeFor in src/tracking/derive.ts, tested against the same
// cases (slip-cases.json "wake"): the longest idle stretch of at least overnightMinMinutes that
// overlaps the sleep window; its end is waking.

private const val MINUTE = 60_000L
private const val HOUR = 60 * MINUTE

/** A usage event as the rule needs it (kind as in device_event). */
data class WakeEvent(val kind: String, val ts: Long, val app: String?)

data class WakeSettings(
  val overnightMinMinutes: Int,
  val glanceMaxMinutes: Int,
  val sleepWindowStart: String,
  val sleepWindowEnd: String,
  val wakeTarget: String,
)

/** awake (at = end of the night), sleepless (at = the wake target), or pending (at = null). */
data class Wake(val status: String, val at: Long?, val settled: Boolean)

object WakeRule {
  private val KIND_ORDER = mapOf(
    "app_bg" to 0, "utility_end" to 1, "screen_off" to 2, "shutdown" to 3, "startup" to 4,
    "screen_on" to 5, "unlock" to 6, "utility_start" to 7, "app_fg" to 8, "window" to 9,
  )

  /** The sleep window leading into `day` (00:00–08:00 on the morning it starts). */
  fun sleepWindow(day: String, clock: DayClock, s: WakeSettings, boundaryHour: Int): Block {
    val startMin = minutes(s.sleepWindowStart)
    val endMin = minutes(s.sleepWindowEnd)
    val end = if (endMin < boundaryHour * 60) clock.timeOnDate(day, -1, s.sleepWindowEnd)
    else clock.timeOn(day, s.sleepWindowEnd)
    val length = ((endMin - startMin + 1440) % 1440).let { if (it == 0) 1440 else it }
    return Block(end - length * MINUTE, end)
  }

  /** Earliest event the day needs: enough before the window to see a night that began early. */
  fun lookbackStart(day: String, clock: DayClock, s: WakeSettings, boundaryHour: Int): Long {
    val window = sleepWindow(day, clock, s, boundaryHour)
    return minOf(clock.dayStart(day), window.start - s.overnightMinMinutes * MINUTE - HOUR)
  }

  fun wake(
    events: List<WakeEvent>,
    day: String,
    clock: DayClock,
    s: WakeSettings,
    boundaryHour: Int,
    now: Long,
  ): Wake {
    val window = sleepWindow(day, clock, s, boundaryHour)
    val from = lookbackStart(day, clock, s, boundaryHour)
    val sorted = normalize(events)
    val busy = activity(sorted, from, now, s.glanceMaxMinutes * MINUTE)
    fun overlaps(start: Long, end: Long) = start < window.end && end > window.start
    var idleFrom = from
    var longest: Block? = null
    for (span in busy) {
      if (span.start > idleFrom) {
        val gap = Block(idleFrom, span.start)
        val long = gap.end - gap.start >= s.overnightMinMinutes * MINUTE
        if (long && overlaps(gap.start, gap.end) &&
          (longest == null || gap.end - gap.start > longest.end - longest.start)
        ) {
          longest = gap
        }
      }
      idleFrom = maxOf(idleFrom, span.end)
    }
    val ongoing = now > idleFrom && overlaps(idleFrom, now)
    // Past the window with nothing idle across it, no new night can turn up.
    val settled = now >= window.end && !ongoing
    if (longest != null) return Wake("awake", longest.end, settled)
    if (settled) return Wake("sleepless", clock.timeOn(day, s.wakeTarget), true)
    return Wake("pending", null, false)
  }

  private fun normalize(events: List<WakeEvent>): List<WakeEvent> =
    events.distinctBy { "${it.kind}|${it.ts}|${it.app ?: ""}" }
      .sortedWith(compareBy<WakeEvent> { it.ts }.thenBy { KIND_ORDER[it.kind] ?: 99 })

  /** Screen-on stretches and app uses, joined when under a minute apart, minus glances. */
  private fun activity(events: List<WakeEvent>, from: Long, now: Long, glanceMs: Long): List<Block> {
    val spans = (screenOn(events, now) + appUses(events, now))
      .filter { it.end > from }
      .sortedBy { it.start }
    val merged = ArrayList<Block>()
    for (span in spans) {
      val last = merged.lastOrNull()
      if (last != null && span.start - last.end < MINUTE) {
        merged[merged.size - 1] = Block(last.start, maxOf(last.end, span.end))
      } else {
        merged.add(span)
      }
    }
    return merged.filter { it.end - it.start >= glanceMs }
  }

  private fun screenOn(events: List<WakeEvent>, now: Long): List<Block> {
    val list = ArrayList<Block>()
    var on: Long? = null
    for (e in events) {
      if (e.ts > now) break
      if ((e.kind == "screen_on" || e.kind == "unlock") && on == null) on = e.ts
      if ((e.kind == "screen_off" || e.kind == "shutdown") && on != null) {
        if (e.ts > on) list.add(Block(on, e.ts))
        on = null
      }
    }
    if (on != null && now > on) list.add(Block(on, now))
    return list
  }

  private fun appUses(events: List<WakeEvent>, now: Long): List<Block> {
    val uses = ArrayList<Block>()
    var openApp: String? = null
    var openStart = 0L
    var lastTs = 0L
    fun close(end: Long) {
      if (openApp != null && end > openStart) uses.add(Block(openStart, end))
      openApp = null
    }
    for (e in events) {
      if (e.ts > now) break
      // A startup without a shutdown before it (battery died): the app ended by the last event.
      if (e.kind == "startup") close(lastTs)
      lastTs = e.ts
      when {
        e.kind == "app_fg" && e.app != null -> {
          close(e.ts)
          openApp = e.app
          openStart = e.ts
        }
        e.kind == "app_bg" -> if (openApp == e.app) close(e.ts)
        e.kind == "screen_off" || e.kind == "shutdown" -> close(e.ts)
      }
    }
    close(now)
    return uses
  }

  private fun minutes(time: String): Int {
    val (h, m) = time.split(":").map { it.toInt() }
    return h * 60 + m
  }
}
