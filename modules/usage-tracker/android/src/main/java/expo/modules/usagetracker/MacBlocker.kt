package expo.modules.usagetracker

import android.content.Context
import android.util.Log
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

private const val TAG = "MacBlocker"
private const val TIMEOUT_MS = 4000

/**
 * The blocker's own sync with the paired Mac, for the blocker state only: the app syncs
 * everything, but only while it's open, so a pass ended on the Mac would wait for the app. The
 * Mac's copy (mac/server.ts /sync/blocker) wins when it's newer, as in the app (model.ts newest).
 * Wi-Fi only: off the home network the request just fails.
 */
internal object MacBlocker {
  /** True when the Mac's state was newer and is now the phone's. Blocking: off the main thread. */
  fun pull(context: Context): Boolean {
    val store = BlockerStore(context)
    val code = try {
      JSONObject(store.mac() ?: return false)
    } catch (e: Exception) {
      return false
    }
    val token = code.optString("token").ifEmpty { return false }
    val port = code.optInt("port").takeIf { it > 0 } ?: return false
    val hosts = listOf(code.optString("host"), code.optString("hostname"))
      .filter { it.isNotEmpty() && it != "null" }
    for (host in hosts) {
      val state = try {
        fetch("http://$host:$port/sync/blocker", token)
      } catch (e: Exception) {
        Log.d(TAG, "no answer from $host: $e")
        continue
      } ?: return false
      if (updatedAt(state) <= updatedAt(store.stateJson())) return false
      store.writeState(state)
      return true
    }
    return false
  }

  /** The Mac's state JSON, or null when it has none. */
  private fun fetch(url: String, token: String): String? {
    val conn = URL(url).openConnection() as HttpURLConnection
    try {
      conn.connectTimeout = TIMEOUT_MS
      conn.readTimeout = TIMEOUT_MS
      conn.setRequestProperty("Authorization", "Bearer $token")
      if (conn.responseCode != 200) throw IllegalStateException("HTTP ${conn.responseCode}")
      val body = JSONObject(conn.inputStream.bufferedReader().use { it.readText() })
      if (!body.optBoolean("ok")) throw IllegalStateException(body.optString("error"))
      return if (body.isNull("state")) null else body.getString("state")
    } finally {
      conn.disconnect()
    }
  }

  private fun updatedAt(json: String?): Long = try {
    if (json == null) 0L else JSONObject(json).optLong("updatedAt", 0L)
  } catch (e: Exception) {
    0L
  }
}
