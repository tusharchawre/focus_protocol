package expo.modules.usagetracker

import org.json.JSONObject
import java.util.Calendar
import java.util.Locale
import java.util.TimeZone

// The Blocking list's rules, read from the state the app saves (src/blocker/model.ts writes it
// and holds the same rules; src/blocker/cases.json is checked against both).

/** A blocked site: its host (subdomains included) and an optional path prefix. */
internal data class BlockEntry(val host: String, val path: String) {
  val label: String
    get() = host + path
}

internal data class ParsedUrl(val host: String, val path: String)

internal object BlockUrl {
  private val SCHEME = Regex("^[a-z][a-z0-9+.-]*://")

  /** "https://www.YouTube.com/shorts/" → youtube.com + /shorts; null if it isn't a site. */
  fun entry(input: String): BlockEntry? {
    val url = parse(input) ?: return null
    return BlockEntry(url.host, url.path.trimEnd('/'))
  }

  /** Host (lowercase, no www.) and path of an address as a browser shows it. */
  fun parse(text: String): ParsedUrl? {
    var s = text.trim().lowercase()
    if (s.isEmpty() || s.any { it.isWhitespace() }) return null
    s = s.replaceFirst(SCHEME, "")
    val cut = s.indexOfFirst { it == '/' || it == '?' || it == '#' }
    var host = if (cut < 0) s else s.substring(0, cut)
    var path = if (cut < 0) "" else s.substring(cut)
    val query = path.indexOfFirst { it == '?' || it == '#' }
    if (query >= 0) path = path.substring(0, query)
    host = host.substringAfterLast('@').substringBefore(':').trimEnd('.')
    if (host.startsWith("www.")) host = host.substring(4)
    if (!host.contains('.') || host.startsWith('.') || host.contains("..")) return null
    if (!host.all { it.isLetterOrDigit() || it == '.' || it == '-' }) return null
    return ParsedUrl(host, path)
  }

  fun matches(entry: BlockEntry, url: ParsedUrl): Boolean {
    if (url.host != entry.host && !url.host.endsWith("." + entry.host)) return false
    if (entry.path.isEmpty()) return true
    return url.path == entry.path || url.path.startsWith(entry.path + "/")
  }
}

/** The rules in force at one moment, after the pending changes due by then. */
internal class BlockRules(
  val entries: List<BlockEntry>,
  /** Minutes since midnight [start, end) when the sites open, or null: never. */
  val window: IntArray?,
  val strict: Boolean,
  val timeZone: TimeZone,
  /** Package names of blocked apps. */
  val apps: Set<String> = emptySet(),
  /** The app's day start hour (04:00), for the block page. */
  val dayStart: Int = 4,
  /** Entries (by label) whose names never show: the page and the log say "A private site". */
  val private: Set<String> = emptySet(),
) {
  /** What the block page, the message and the log call an entry. */
  fun displayName(entry: BlockEntry): String =
    if (entry.label in private) PRIVATE_NAME else entry.label

  val isEmpty: Boolean
    get() = entries.isEmpty() && apps.isEmpty()

  fun isOpen(now: Long): Boolean {
    val w = window ?: return false
    return within(minuteOfDay(now), w[0], w[1])
  }

  /** The entry an address falls under, or null. */
  fun match(text: String): BlockEntry? {
    val url = BlockUrl.parse(text) ?: return null
    return entries.firstOrNull { BlockUrl.matches(it, url) }
  }

  /** When the sites open, "22:00", or null: never. */
  fun opensAt(): String? {
    val w = window ?: return null
    return String.format(Locale.ROOT, "%02d:%02d", w[0] / 60, w[0] % 60)
  }

  /** "opens 22:00", or "" when there's no window. */
  fun opensText(): String = opensAt()?.let { "opens $it" } ?: ""

  fun minuteOfDay(now: Long): Int {
    val cal = Calendar.getInstance(timeZone)
    cal.timeInMillis = now
    return cal.get(Calendar.HOUR_OF_DAY) * 60 + cal.get(Calendar.MINUTE)
  }

  companion object {
    const val PRIVATE_NAME = "A private site"

    /** [start, end), wrapping past midnight when end < start; empty when they're equal. */
    fun within(minute: Int, start: Int, end: Int): Boolean =
      if (start <= end) minute in start until end else minute >= start || minute < end
  }
}

internal object BlockState {
  val DEFAULT_SITES = listOf("youtube.com", "reddit.com")
  val DEFAULT_APPS = setOf(
    "com.google.android.youtube",
    "com.netflix.mediaclient",
    "com.amazon.avod.thirdpartyclient",
  )
  private val DEFAULT_WINDOW = intArrayOf(22 * 60, 0)

  /** The saved state (null: never saved) with every pending change due by `now` applied. */
  fun rulesAt(json: String?, now: Long): BlockRules {
    if (json == null) return defaults()
    return try {
      parse(JSONObject(json), now)
    } catch (e: Exception) {
      defaults()
    }
  }

  private fun defaults() = BlockRules(
    DEFAULT_SITES.mapNotNull(BlockUrl::entry),
    DEFAULT_WINDOW,
    true,
    TimeZone.getDefault(),
    DEFAULT_APPS,
  )

  private fun parse(o: JSONObject, now: Long): BlockRules {
    val sites = LinkedHashSet<String>()
    val list = o.optJSONArray("sites")
    if (list != null) {
      for (i in 0 until list.length()) {
        val site = list.optString(i)
        if (site.isNotEmpty()) sites.add(site)
      }
    }
    val apps = LinkedHashSet<String>()
    val appList = o.optJSONArray("apps")
    if (appList == null) {
      apps.addAll(DEFAULT_APPS)
    } else {
      for (i in 0 until appList.length()) {
        val app = appList.optString(i)
        if (app.isNotEmpty()) apps.add(app)
      }
    }
    var window = window(o.opt("window"))
    var strict = o.optBoolean("strict", true)
    val pending = o.optJSONArray("pending")
    if (pending != null) {
      val due = (0 until pending.length())
        .mapNotNull { pending.optJSONObject(it) }
        .filter { it.optLong("at", Long.MAX_VALUE) <= now }
        .sortedBy { it.optLong("at") }
      for (p in due) {
        when (p.optString("kind")) {
          "remove" -> sites.remove(p.optString("site"))
          "removeApp" -> apps.remove(p.optString("app"))
          "window" -> window = window(p.opt("window"))
          "strict" -> strict = p.optBoolean("value", true)
        }
      }
    }
    val tz = o.optString("tz")
    val zone = if (tz.isEmpty()) TimeZone.getDefault() else TimeZone.getTimeZone(tz)
    val dayStart = o.optInt("dayStart", 4).coerceIn(0, 23)
    val private = HashSet<String>()
    val privateList = o.optJSONArray("private")
    if (privateList != null) {
      for (i in 0 until privateList.length()) {
        BlockUrl.entry(privateList.optString(i))?.let { private.add(it.label) }
      }
    }
    return BlockRules(sites.mapNotNull(BlockUrl::entry), window, strict, zone, apps, dayStart, private)
  }

  private fun window(value: Any?): IntArray? {
    val w = value as? JSONObject ?: return null
    val start = minutes(w.optString("start")) ?: return null
    val end = minutes(w.optString("end")) ?: return null
    return intArrayOf(start, end)
  }

  private fun minutes(time: String): Int? {
    val parts = time.split(":")
    if (parts.size != 2) return null
    val h = parts[0].toIntOrNull() ?: return null
    val m = parts[1].toIntOrNull() ?: return null
    if (h !in 0..23 || m !in 0..59) return null
    return h * 60 + m
  }
}
