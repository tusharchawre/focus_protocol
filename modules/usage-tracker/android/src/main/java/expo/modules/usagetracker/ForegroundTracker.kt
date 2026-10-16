package expo.modules.usagetracker

import android.app.usage.UsageEvents
import android.app.usage.UsageStatsManager

/** The app in front and when its session began. */
data class FrontApp(val app: String, val sessionStart: Long)

/**
 * Keeps track of the app in front from usage events, reading only what's new since the last
 * poll. A session is the same app with gaps under a minute (another app in between doesn't
 * split it), exactly as the app's Junk classifier sees it.
 */
class ForegroundTracker(private val manager: UsageStatsManager) {
  private var current: FrontApp? = null
  /** Per app, the last session that ended: (start, end), to join a quick return to it. */
  private val lastSeen = HashMap<String, Pair<Long, Long>>()
  private var readUntil = 0L
  /** One event object, reused for every read. */
  private val event = UsageEvents.Event()

  fun front(now: Long): FrontApp? {
    // First read looks back far enough to know a session that was already going.
    val from = if (readUntil == 0L) now - LOOKBACK_MS else readUntil
    if (now > from) {
      val events = manager.queryEvents(from, now)
      while (events.hasNextEvent()) {
        events.getNextEvent(event)
        apply(event.eventType, event.packageName, event.timeStamp)
      }
      readUntil = now
    }
    return current
  }

  private fun apply(type: Int, app: String?, ts: Long) {
    when (type) {
      ACTIVITY_RESUMED -> {
        if (app == null) return
        val open = current
        if (open != null && open.app == app) return
        if (open != null) lastSeen[open.app] = open.sessionStart to ts
        val last = lastSeen[app]
        val start = if (last != null && ts - last.second < SAME_SESSION_GAP_MS) last.first else ts
        current = FrontApp(app, start)
      }
      ACTIVITY_PAUSED -> {
        val open = current
        if (open != null && open.app == app) {
          lastSeen[open.app] = open.sessionStart to ts
          current = null
        }
      }
      SCREEN_NON_INTERACTIVE, DEVICE_SHUTDOWN -> {
        val open = current ?: return
        lastSeen[open.app] = open.sessionStart to ts
        current = null
      }
    }
  }

  companion object {
    private const val ACTIVITY_RESUMED = 1
    private const val ACTIVITY_PAUSED = 2
    private const val SCREEN_NON_INTERACTIVE = 16
    private const val DEVICE_SHUTDOWN = 26
    private const val SAME_SESSION_GAP_MS = 60_000L
    private const val LOOKBACK_MS = 30 * 60_000L
  }
}
