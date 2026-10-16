package expo.modules.usagetracker

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONArray
import org.json.JSONObject

/** What JS tells the watcher once and on every settings or tag change. */
data class WatcherConfig(
  val enabled: Boolean,
  val pollSec: Int,
  val graceMin: Int,
  val junkApps: Set<String>,
  val browsers: Set<String>,
  val boundaryHour: Int,
  val timeZone: String,
  val wakeTarget: String,
  val freeBlockStart: String,
  val freeBlockEnd: String,
  val focusMinutesBeforeChill: Int,
  val earnedAfterWakeMin: Int,
  /** For working out waking natively when JS hasn't run since the boundary. */
  val wake: WakeSettings,
)

/** What JS knows about today: waking, focus, the day's type, and whether First Junk is decided. */
data class WatcherDay(
  val day: String,
  val wakeAt: Long?,
  val focus: List<FocusSpan>,
  val dayType: String,
  val decided: Boolean,
)

/** One "Not Junk" tapped on a nudge, waiting for JS to save it. */
data class PendingNotJunk(val day: String, val app: String, val sessionStart: Long)

/**
 * The watcher's state, in SharedPreferences so the service can run after a reboot or with the
 * app closed: the config and today's state from JS, and what it did today.
 */
class WatcherStore(context: Context) {
  val prefs: SharedPreferences =
    context.getSharedPreferences("focus_protocol_watcher", Context.MODE_PRIVATE)

  fun setConfig(json: String) = prefs.edit().putString(KEY_CONFIG, json).apply()

  fun setDay(json: String) = prefs.edit().putString(KEY_DAY, json).apply()

  fun config(): WatcherConfig? = prefs.getString(KEY_CONFIG, null)?.let { raw ->
    try {
      val o = JSONObject(raw)
      WatcherConfig(
        enabled = o.optBoolean("enabled", false),
        pollSec = o.optInt("pollSec", 10).coerceAtLeast(2),
        graceMin = o.optInt("graceMin", 3),
        junkApps = o.optJSONArray("junkApps").strings().toSet(),
        browsers = o.optJSONArray("browsers").strings().toSet(),
        boundaryHour = o.optInt("boundaryHour", 4),
        timeZone = o.optString("timeZone", "UTC"),
        wakeTarget = o.optString("wakeTarget", "11:00"),
        freeBlockStart = o.optJSONObject("freeBlock")?.optString("start") ?: "00:00",
        freeBlockEnd = o.optJSONObject("freeBlock")?.optString("end") ?: "02:00",
        focusMinutesBeforeChill = o.optInt("focusMinutesBeforeChill", 60),
        earnedAfterWakeMin = o.optInt("earnedAfterWakeMin", 120),
        wake = WakeSettings(
          overnightMinMinutes = o.optInt("overnightMinMinutes", 180),
          glanceMaxMinutes = o.optInt("glanceMaxMinutes", 2),
          sleepWindowStart = o.optJSONObject("sleepWindow")?.optString("start") ?: "00:00",
          sleepWindowEnd = o.optJSONObject("sleepWindow")?.optString("end") ?: "08:00",
          wakeTarget = o.optString("wakeTarget", "11:00"),
        ),
      )
    } catch (e: Exception) {
      null
    }
  }

  fun day(): WatcherDay? = prefs.getString(KEY_DAY, null)?.let { raw ->
    try {
      val o = JSONObject(raw)
      val focus = o.optJSONArray("focus") ?: JSONArray()
      WatcherDay(
        day = o.getString("day"),
        wakeAt = if (o.isNull("wakeAt")) null else o.getLong("wakeAt"),
        focus = (0 until focus.length()).map {
          val f = focus.getJSONObject(it)
          FocusSpan(f.getLong("end"), f.getInt("minutes"))
        },
        dayType = o.optString("dayType", "normal"),
        decided = o.optBoolean("decided", false),
      )
    } catch (e: Exception) {
      null
    }
  }

  /** The day the watcher stopped for (First Junk decided or nudged); it wakes on the next. */
  var idleDay: String?
    get() = prefs.getString(KEY_IDLE_DAY, null)
    set(value) = prefs.edit().putString(KEY_IDLE_DAY, value).apply()

  /** Polls so far on `day` (saved now and then by the service, for the battery check). */
  fun savePolls(day: String, count: Int) =
    prefs.edit().putString(KEY_POLL_DAY, day).putInt(KEY_POLLS, count).apply()

  fun pollsToday(day: String): Int =
    if (prefs.getString(KEY_POLL_DAY, null) == day) prefs.getInt(KEY_POLLS, 0) else 0

  fun addPendingNotJunk(item: PendingNotJunk) {
    val list = JSONArray(prefs.getString(KEY_PENDING, "[]"))
    list.put(
      JSONObject().put("day", item.day).put("app", item.app).put("sessionStart", item.sessionStart),
    )
    prefs.edit().putString(KEY_PENDING, list.toString()).apply()
  }

  /** The Not Junk taps waiting for JS, as JSON, cleared as they're handed over. */
  fun takePendingNotJunk(): String {
    val raw = prefs.getString(KEY_PENDING, "[]") ?: "[]"
    prefs.edit().remove(KEY_PENDING).apply()
    return raw
  }

  private fun JSONArray?.strings(): List<String> =
    if (this == null) emptyList() else (0 until length()).map { getString(it) }

  companion object {
    private const val KEY_CONFIG = "config"
    private const val KEY_DAY = "day"
    private const val KEY_IDLE_DAY = "idleDay"
    private const val KEY_POLL_DAY = "pollDay"
    private const val KEY_POLLS = "polls"
    private const val KEY_PENDING = "pendingNotJunk"
  }
}
