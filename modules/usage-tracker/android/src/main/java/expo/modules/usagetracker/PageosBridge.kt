package expo.modules.usagetracker

import android.content.Context
import android.net.Uri
import android.util.Log
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL

/**
 * PageOS, the reading app, shares its library through Focus Protocol (src/sync/pageos.ts).
 * PageOS exports a content provider that only Focus Protocol may use (it checks our signature):
 * changes since a time as JSON, "apply" for rows from the Mac, and the book files by SHA-256.
 * Files go straight between PageOS and the Mac here, never through JS.
 */
object PageosBridge {
  private const val TAG = "PageosBridge"
  /** The installed PageOS: the release build, else the dev build. */
  private val AUTHORITIES = listOf("app.pageos.sync", "app.pageos.debug.sync")
  private const val TIMEOUT_MS = 15_000

  private fun authority(context: Context): String? = AUTHORITIES.firstOrNull {
    context.packageManager.resolveContentProvider(it, 0) != null
  }

  /** PageOS's changes since `since` (its clock, ms): `{now, hashes, payload}`, or null without PageOS. */
  fun changes(context: Context, since: Long): String? {
    val auth = authority(context) ?: return null
    return try {
      val uri = Uri.parse("content://$auth/changes?since=$since")
      context.contentResolver.openInputStream(uri)?.use { it.readBytes().toString(Charsets.UTF_8) }
    } catch (e: Exception) {
      Log.w(TAG, "changes: ${e.message}")
      null
    }
  }

  /** Rows for PageOS to take in; returns its answer (`{missing}`), or null without PageOS. */
  fun apply(context: Context, json: String): String? {
    val auth = authority(context) ?: return null
    return try {
      val extras = android.os.Bundle().apply { putString("json", json) }
      context.contentResolver.call(Uri.parse("content://$auth"), "apply", null, extras)?.getString("json")
    } catch (e: Exception) {
      Log.w(TAG, "apply: ${e.message}")
      null
    }
  }

  /** Uploads PageOS's copy of a book to the Mac (PUT {base}/sync/reading/file?hash=…). */
  fun sendFile(context: Context, hash: String, bases: List<String>, token: String): Boolean {
    val auth = authority(context) ?: return false
    val uri = Uri.parse("content://$auth/book/$hash")
    for (base in bases) {
      try {
        val input = context.contentResolver.openInputStream(uri) ?: return false
        input.use { send(URL("$base/sync/reading/file?hash=$hash"), token, it) }
        return true
      } catch (e: Exception) {
        Log.w(TAG, "sendFile $base: ${e.message}")
      }
    }
    return false
  }

  /** Downloads a book from the Mac into PageOS's incoming folder, ready for "apply". */
  fun fetchFile(context: Context, hash: String, bases: List<String>, token: String): Boolean {
    val auth = authority(context) ?: return false
    val uri = Uri.parse("content://$auth/incoming/$hash")
    for (base in bases) {
      try {
        val conn = (URL("$base/sync/reading/file?hash=$hash").openConnection() as HttpURLConnection).apply {
          connectTimeout = TIMEOUT_MS
          readTimeout = TIMEOUT_MS * 4
          setRequestProperty("Authorization", "Bearer $token")
        }
        try {
          if (conn.responseCode != 200) return false
          val out = context.contentResolver.openOutputStream(uri, "w") ?: return false
          out.use { o -> conn.inputStream.use { it.copyTo(o) } }
          return true
        } finally {
          conn.disconnect()
        }
      } catch (e: Exception) {
        Log.w(TAG, "fetchFile $base: ${e.message}")
      }
    }
    return false
  }

  private fun send(url: URL, token: String, body: InputStream) {
    val conn = (url.openConnection() as HttpURLConnection).apply {
      requestMethod = "PUT"
      doOutput = true
      connectTimeout = TIMEOUT_MS
      readTimeout = TIMEOUT_MS * 4
      setChunkedStreamingMode(64 * 1024)
      setRequestProperty("Authorization", "Bearer $token")
      setRequestProperty("Content-Type", "application/epub+zip")
    }
    try {
      conn.outputStream.use { body.copyTo(it) }
      if (conn.responseCode != 200) error("HTTP ${conn.responseCode}")
    } finally {
      conn.disconnect()
    }
  }
}
