package expo.modules.usagetracker

import android.content.Context
import java.io.File

/**
 * The sites the browsers looked up, as the blocker's VPN answers them: "this browser asked for
 * youtube.com at 15:10". Android's usage history only says Brave was open; this says what for,
 * so tracking can count Brave as Junk only while it's on a Junk site.
 *
 * Kept on the phone in a small file (time, browser, site), at most once a minute per browser
 * and site, for 8 days; the app copies it into its own database when it syncs tracking. A site
 * is stored by its registrable domain (m.youtube.com → youtube.com); a private site only as its
 * fingerprint, never its name. Lookups the blocker refused or turned into the block page aren't
 * stored: the site never loaded.
 */
internal object SiteLog {
  private const val FILE = "site-lookups.tsv"
  private const val SAME_MS = 60_000L
  private const val KEEP_MS = 8 * 24 * 60 * 60_000L
  private const val MAX_BYTES = 1_000_000L
  private val SECOND_LEVEL = setOf("co", "com", "org", "net", "gov", "ac", "edu", "gen", "firm", "ind", "nic", "res")

  private val last = HashMap<String, Long>()
  private val lastTs = HashMap<String, Long>()

  class Lookup(val ts: Long, val pkg: String, val site: String)

  /** "www.m.youtube.com" → "youtube.com"; "bbc.co.uk" stays; null for names that aren't sites. */
  fun registrable(name: String): String? {
    val host = name.trimEnd('.').lowercase()
    if (!host.contains('.') || host.endsWith(".arpa") || host.endsWith(".local")) return null
    if (host.all { it.isDigit() || it == '.' }) return null
    val labels = host.split('.')
    if (labels.size <= 2) return host
    val take = if (labels.last().length == 2 && labels[labels.size - 2] in SECOND_LEVEL) 3 else 2
    return labels.takeLast(take).joinToString(".")
  }

  @Synchronized
  fun record(context: Context, pkg: String, site: String) {
    var ts = System.currentTimeMillis()
    val key = "$pkg $site"
    val prev = last[key]
    if (prev != null && ts - prev < SAME_MS) return
    last[key] = ts
    if (last.size > 4000) last.entries.removeAll { ts - it.value > SAME_MS }
    // Strictly increasing per browser: the app's event table keeps one row per (browser, time).
    lastTs[pkg]?.let { if (ts <= it) ts = it + 1 }
    lastTs[pkg] = ts
    try {
      val file = File(context.filesDir, FILE)
      file.appendText("$ts\t$pkg\t$site\n")
      VpnStats.sites.incrementAndGet()
      VpnStats.lastSite = "$pkg $site"
      if (file.length() > MAX_BYTES) prune(file, ts)
    } catch (e: Exception) {
      // not recorded
    }
  }

  @Synchronized
  fun read(context: Context, from: Long, to: Long): List<Lookup> {
    val file = File(context.filesDir, FILE)
    if (!file.exists()) return emptyList()
    return try {
      file.readLines().mapNotNull { line ->
        val parts = line.split('\t')
        val ts = parts.getOrNull(0)?.toLongOrNull()
        if (parts.size != 3 || ts == null || ts < from || ts >= to) null else Lookup(ts, parts[1], parts[2])
      }
    } catch (e: Exception) {
      emptyList()
    }
  }

  private fun prune(file: File, now: Long) {
    val keep = file.readLines().filter { (it.substringBefore('\t').toLongOrNull() ?: 0) > now - KEEP_MS }
    file.writeText(if (keep.isEmpty()) "" else keep.joinToString("\n", postfix = "\n"))
  }
}
