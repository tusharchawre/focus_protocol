package expo.modules.usagetracker

import android.content.Context
import org.json.JSONArray

private const val PREFS = "focus_blocker"
private const val KEY_STATE = "state"
private const val KEY_ARMED = "armedAt"
private const val KEY_ALIVE = "aliveAt"
private const val KEY_HITS = "hits"
private const val KEY_RUNNING = "running"
private const val KEY_REVOKED = "revokedAt"
private const val KEY_MAC = "mac"
private const val MAX_HITS = 300

/**
 * The Blocking list's storage, shared by the blocker's VPN and the app (one process). The app
 * writes the state; the VPN writes when it first ran (armed), whether it runs, when it was
 * switched off from outside, and each block.
 */
internal class BlockerStore(context: Context) {
  private val prefs = context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

  fun stateJson(): String? = prefs.getString(KEY_STATE, null)

  fun writeState(json: String) {
    prefs.edit().putString(KEY_STATE, json).apply()
  }

  /** The paired Mac's pair code (JSON: host, hostname, port, token), or null. */
  fun mac(): String? = prefs.getString(KEY_MAC, null)

  fun writeMac(json: String?) {
    if (json != mac()) prefs.edit().putString(KEY_MAC, json).apply()
  }

  fun rules(now: Long): BlockRules = BlockState.rulesAt(stateJson(), now)

  /** When the service first ran; from then on, loosening waits a day. 0 = never. */
  fun armedAt(): Long = prefs.getLong(KEY_ARMED, 0L)

  fun markArmed(now: Long) {
    if (armedAt() == 0L) prefs.edit().putLong(KEY_ARMED, now).apply()
  }

  fun aliveAt(): Long = prefs.getLong(KEY_ALIVE, 0L)

  /** The tunnel is up. */
  fun running(): Boolean = prefs.getBoolean(KEY_RUNNING, false)

  fun markRunning(on: Boolean) {
    prefs.edit().putBoolean(KEY_RUNNING, on).apply()
    if (on) touch(System.currentTimeMillis())
  }

  /** When the VPN was last switched off in Settings or by another VPN (0: never). */
  fun revokedAt(): Long = prefs.getLong(KEY_REVOKED, 0L)

  fun markRevoked(now: Long) {
    prefs.edit().putLong(KEY_REVOKED, now).putBoolean(KEY_RUNNING, false).apply()
  }

  /** At most one write a minute. */
  fun touch(now: Long) {
    if (now - aliveAt() >= 60_000L) prefs.edit().putLong(KEY_ALIVE, now).apply()
  }

  /** Recent blocks as a JSON array of [timestamp, site], oldest first. */
  fun hitsJson(): String = prefs.getString(KEY_HITS, null) ?: "[]"

  fun recordHit(now: Long, site: String) {
    val old = try {
      JSONArray(hitsJson())
    } catch (e: Exception) {
      JSONArray()
    }
    val next = JSONArray()
    for (i in maxOf(0, old.length() - MAX_HITS + 1) until old.length()) next.put(old.get(i))
    next.put(JSONArray().put(now).put(site))
    prefs.edit().putString(KEY_HITS, next.toString()).apply()
  }
}
