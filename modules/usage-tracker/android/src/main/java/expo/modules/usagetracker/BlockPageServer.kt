package expo.modules.usagetracker

import android.content.Context
import android.net.Uri
import android.util.Log
import org.json.JSONArray
import java.io.BufferedReader
import java.io.IOException
import java.io.InputStreamReader
import java.io.OutputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.Calendar
import java.util.Locale
import kotlin.concurrent.thread

private const val TAG = "BlockPage"
private val PORTS = listOf(47213, 47214, 47215, 47216)

/**
 * The block page, served on the phone only (127.0.0.1, never the network): a blocked tab goes
 * to http://127.0.0.1:47213/blocked?site=youtube.com. It looks like the app's status card:
 * black, Instrument Serif and Sans (the app's own fonts, served here too), "Opens in …", the day
 * bar with the open window and now, and today's blocks. Runs while the blocker's VPN runs.
 */
internal class BlockPageServer(context: Context) {
  private val app = context.applicationContext
  private val store = BlockerStore(app)
  private val fonts = HashMap<Int, ByteArray>()

  @Volatile
  private var socket: ServerSocket? = null

  /** Where the VPN's relay hands over browser connections to a blocked site (TcpRelay). */
  @Volatile
  private var relay: ServerSocket? = null

  val port: Int
    get() = socket?.localPort ?: 0

  val relayPort: Int
    get() = relay?.localPort ?: 0

  fun start() {
    if (socket != null) return
    val server = PORTS.firstNotNullOfOrNull { p ->
      try {
        ServerSocket(p, 16, InetAddress.getByName("127.0.0.1"))
      } catch (e: IOException) {
        null
      }
    }
    if (server == null) {
      Log.w(TAG, "no free port for the block page")
      return
    }
    socket = server
    startRelay()
    thread(name = "focus-block-page", isDaemon = true) {
      while (!server.isClosed) {
        val client = try {
          server.accept()
        } catch (e: IOException) {
          break
        }
        try {
          handle(client)
        } catch (e: Exception) {
          Log.w(TAG, "request failed", e)
        } finally {
          try {
            client.close()
          } catch (e: IOException) {
            // closing anyway
          }
        }
      }
    }
  }

  fun stop() {
    for (s in listOf(socket, relay)) {
      try {
        s?.close()
      } catch (e: IOException) {
        // closing anyway
      }
    }
    socket = null
    relay = null
  }

  /**
   * Connections from the relay: a first line "youtube.com http", then the browser's own bytes.
   */
  private fun startRelay() {
    val server = try {
      ServerSocket(0, 32, InetAddress.getByName("127.0.0.1"))
    } catch (e: IOException) {
      Log.w(TAG, "no port for the relay", e)
      return
    }
    relay = server
    thread(name = "focus-block-relay", isDaemon = true) {
      while (!server.isClosed) {
        val client = try {
          server.accept()
        } catch (e: IOException) {
          break
        }
        thread(name = "focus-block-relayed", isDaemon = true) {
          try {
            relayed(client)
          } catch (e: Exception) {
            Log.w(TAG, "relayed request failed", e)
          } finally {
            try {
              client.close()
            } catch (e: IOException) {
              // closing anyway
            }
          }
        }
      }
    }
  }

  private fun relayed(raw: Socket) {
    raw.soTimeout = 10_000
    val input = raw.getInputStream()
    val line = StringBuilder()
    while (line.length < 300) {
      val b = input.read()
      if (b < 0) return
      if (b == '\n'.code) break
      line.append(b.toChar())
    }
    handle(raw, line.toString().substringBefore(' '))
  }

  /** The page for a blocked site or app, or null while the server isn't up. */
  fun url(site: String): String? {
    val p = port
    return if (p == 0) null else "http://127.0.0.1:$p/blocked?site=${Uri.encode(site)}"
  }

  /** A request on 127.0.0.1, or (with `site`) one a browser sent to a blocked site. */
  private fun handle(client: Socket, site: String? = null) {
    if (site == null) client.soTimeout = 3000
    val reader = BufferedReader(InputStreamReader(client.getInputStream(), Charsets.UTF_8))
    val request = reader.readLine() ?: return
    while (true) {
      val line = reader.readLine() ?: break
      if (line.isEmpty()) break
    }
    val target = request.split(' ').getOrNull(1) ?: "/"
    val out = client.getOutputStream()
    val path = target.substringBefore('?')
    if (site != null && !path.startsWith("/__focus/")) {
      // https://youtube.com/anything: the page for whatever entry it falls under.
      val rules = store.rules(System.currentTimeMillis())
      val name = rules.match("https://$site$target")?.let(rules::displayName) ?: site
      return send(out, "200 OK", "text/html; charset=utf-8", page(name).toByteArray(Charsets.UTF_8))
    }
    when (path) {
      "/blocked" -> {
        val site = Uri.parse("http://page$target").getQueryParameter("site") ?: "This site"
        send(out, "200 OK", "text/html; charset=utf-8", page(site).toByteArray(Charsets.UTF_8))
      }
      // Counts from the blocker's VPN, for checking it over adb (adb forward + curl).
      "/status" -> send(out, "200 OK", "application/json", VpnStats.json().toByteArray())
      "/serif.ttf", "/__focus/serif.ttf" -> send(out, "200 OK", "font/ttf", font(R.font.fp_instrument_serif), cache = true)
      "/sans.ttf", "/__focus/sans.ttf" -> send(out, "200 OK", "font/ttf", font(R.font.fp_instrument_sans), cache = true)
      else -> send(out, "404 Not Found", "text/plain", "Not found".toByteArray())
    }
  }

  private fun send(out: OutputStream, status: String, type: String, body: ByteArray, cache: Boolean = false) {
    val head = "HTTP/1.1 $status\r\n" +
      "Content-Type: $type\r\n" +
      "Content-Length: ${body.size}\r\n" +
      "Cache-Control: ${if (cache) "max-age=86400" else "no-store"}\r\n" +
      "Connection: close\r\n\r\n"
    out.write(head.toByteArray(Charsets.US_ASCII))
    out.write(body)
    out.flush()
  }

  private fun font(id: Int): ByteArray = synchronized(fonts) {
    fonts.getOrPut(id) { app.resources.openRawResource(id).use { it.readBytes() } }
  }

  private fun page(site: String): String {
    val now = System.currentTimeMillis()
    val rules = store.rules(now)
    val w = rules.window
    val nowMinute = rules.minuteOfDay(now)
    val toOpen = w?.let { (((it[0] - nowMinute) % 1440) + 1440) % 1440 }
    val headline = if (toOpen == null) "Blocked all day" else "Opens in ${duration(toOpen)}"
    val start = rules.dayStart * 60
    fun pos(minute: Int) = ((((minute - start) % 1440) + 1440) % 1440) * 100.0 / 1440
    val segments = StringBuilder()
    if (w != null && w[0] != w[1]) {
      val a = pos(w[0])
      val b = pos(w[1])
      val parts = if (a < b) listOf(a to b) else listOf(a to 100.0, 0.0 to b)
      for ((from, to) in parts) {
        if (to > from) segments.append(seg(from, to - from))
      }
    }
    val ticks = (0..4).joinToString("") { i ->
      "<span>${"%02d".format(Locale.ROOT, (rules.dayStart + i * 6) % 24)}:00</span>"
    }
    val blocks = blocksToday(now, rules)
    val opens = w?.let { "opens at %02d:%02d".format(Locale.ROOT, it[0] / 60, it[0] % 60) } ?: "never opens"
    val meta = "Blocked $blocks ${if (blocks == 1) "time" else "times"} today · $opens"
    val name = escape(site)
    return """<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="color-scheme" content="dark"><meta name="theme-color" content="#000000">
<title>Blocked · $name</title><style>
@font-face{font-family:S;src:url(/__focus/serif.ttf)}@font-face{font-family:N;src:url(/__focus/sans.ttf)}
*{box-sizing:border-box}html,body{margin:0;background:#000;color:#F5F5F5;font-family:N,sans-serif}
main{min-height:100vh;padding:56px 22px 40px;display:flex;flex-direction:column;justify-content:center;gap:18px;max-width:560px;margin:0 auto}
.label{display:flex;align-items:center;gap:8px;font-size:12px;letter-spacing:1.2px;color:#3DD26B}
.dot{width:8px;height:8px;border-radius:50%;background:#3DD26B}
h1{margin:0;font:400 46px/1.05 S,serif;word-break:break-word}h1 span{color:#8E8E93}
.card{background:#161616;border:1px solid #262626;border-radius:24px;padding:18px;display:flex;flex-direction:column;gap:12px}
.big{font:400 34px/1.1 S,serif}
.bar{position:relative;height:14px;border-radius:7px;background:#1F1F1F;border:1px solid #333}
.seg{position:absolute;top:-1px;bottom:-1px;border-radius:7px;background:#FF9F43}
.now{position:absolute;top:-6px;bottom:-6px;width:2px;margin-left:-1px;border-radius:1px;background:#F5F5F5}
.ticks{display:flex;justify-content:space-between;font-size:10px;color:#8E8E93;margin-top:-4px}
.meta{font-size:13px;color:#8E8E93}.foot{font-size:12px;letter-spacing:1.2px;color:#8E8E93;padding:0 4px}
</style></head><body><main>
<div class="label"><span class="dot"></span>BLOCKING</div>
<h1>$name<br><span>is blocked</span></h1>
<div class="card"><div class="big" id="h" data-mins="${toOpen ?: -1}">$headline</div>
<div class="bar">$segments<div class="now" style="left:${"%.2f".format(Locale.ROOT, pos(nowMinute))}%"></div></div>
<div class="ticks">$ticks</div><div class="meta">$meta</div></div>
<div class="foot">FOCUS PROTOCOL</div>
</main><script>(function(){var h=document.getElementById('h'),m=+h.dataset.mins;if(m<0)return;
function f(x){if(x<=0)return 'Open now';var a=Math.floor(x/60),b=x%60;
return 'Opens in '+(a?a+'h'+(b?' '+(b<10?'0':'')+b+'m':''):b+'m')}
setInterval(function(){m--;h.textContent=f(m)},60000)})()</script></body></html>"""
  }

  private fun seg(left: Double, width: Double) =
    "<div class=\"seg\" style=\"left:%.2f%%;width:%.2f%%\"></div>".format(Locale.ROOT, left, width)

  /** "8h 45m", "45m", "2h": the app's formatMinutes. */
  private fun duration(minutes: Int): String {
    if (minutes < 60) return "${minutes}m"
    val h = minutes / 60
    val m = minutes % 60
    return if (m == 0) "${h}h" else "${h}h ${"%02d".format(Locale.ROOT, m)}m"
  }

  /** Blocks since the day's start (04:00) in the window's time zone. */
  private fun blocksToday(now: Long, rules: BlockRules): Int {
    val cal = Calendar.getInstance(rules.timeZone)
    cal.timeInMillis = now
    if (cal.get(Calendar.HOUR_OF_DAY) < rules.dayStart) cal.add(Calendar.DAY_OF_YEAR, -1)
    cal.set(Calendar.HOUR_OF_DAY, rules.dayStart)
    cal.set(Calendar.MINUTE, 0)
    cal.set(Calendar.SECOND, 0)
    cal.set(Calendar.MILLISECOND, 0)
    val from = cal.timeInMillis
    val hits = try {
      JSONArray(store.hitsJson())
    } catch (e: Exception) {
      JSONArray()
    }
    return (0 until hits.length()).count { (hits.optJSONArray(it)?.optLong(0) ?: 0L) >= from }
  }

  private fun escape(text: String) =
    text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;")
}
