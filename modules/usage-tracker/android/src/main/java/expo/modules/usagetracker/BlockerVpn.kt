package expo.modules.usagetracker

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.ConnectivityManager
import android.net.DnsResolver
import android.net.Uri
import android.net.VpnService
import android.os.Build
import android.os.CancellationSignal
import android.os.Handler
import android.os.Looper
import android.os.ParcelFileDescriptor
import android.os.SystemClock
import android.system.OsConstants
import android.util.Log
import java.io.FileInputStream
import java.io.FileOutputStream
import java.net.InetAddress
import java.net.InetSocketAddress
import java.util.concurrent.Executors
import kotlin.concurrent.thread

private const val TAG = "BlockerVpn"
private const val ADDRESS = "10.111.222.1"
/** The DNS server the VPN advertises; its only route. */
private const val DNS = "10.111.222.2"
private const val CHANNEL = "blocker_alerts"
private const val NOTIFY_EVERY_MS = 60_000L
private const val CHECK_EVERY_MS = 20_000L

/** Browsers we know; any other app that opens web links counts too (Browsers.query). */
internal val KNOWN_BROWSERS = setOf(
  "com.brave.browser", "com.brave.browser_beta", "com.brave.browser_nightly",
  "com.android.chrome", "com.chrome.beta", "com.chrome.dev", "com.chrome.canary",
  "org.mozilla.firefox", "org.mozilla.firefox_beta", "org.mozilla.fenix",
  "com.microsoft.emmx", "com.opera.browser", "com.opera.mini.native",
  "com.sec.android.app.sbrowser", "com.duckduckgo.mobile.android", "com.vivaldi.browser",
  "com.kiwibrowser.browser", "com.vivo.browser",
)

/** Secure-DNS servers a browser could use to go around ours: refused for browsers. */
private val DOH_HOSTS = setOf(
  "dns.google", "dns.google.com", "cloudflare-dns.com", "mozilla.cloudflare-dns.com",
  "chrome.cloudflare-dns.com", "one.one.one.one", "1dot1dot1dot1.cloudflare-dns.com",
  "dns.quad9.net", "dns9.quad9.net", "doh.opendns.com", "dns.adguard.com",
  "dns.adguard-dns.com", "doh.cleanbrowsing.org", "dns.nextdns.io", "doh.dns.sb",
)

/**
 * The blocker, without Accessibility (GPay refuses to pay while any app has an accessibility
 * service on). A local VPN that only the blocked apps and the browsers go through, and only for
 * DNS: every other app, GPay included, never touches it. Each name is judged as it's asked:
 * a blocked app gets no answers at all (no internet); a browser gets none for a blocked site
 * (plain or private fingerprint) or a secure-DNS server; everything else is looked up through
 * the phone's own resolver. Inside the open window or a pass, everything is answered. Nothing
 * leaves the phone except those ordinary lookups.
 */
class BlockerVpn : VpnService() {
  private var tun: ParcelFileDescriptor? = null
  private var output: FileOutputStream? = null
  private var server: BlockPageServer? = null
  private val handler = Handler(Looper.getMainLooper())
  private val resolver = Executors.newFixedThreadPool(4)
  private val notified = HashMap<String, Long>()
  /** The routed apps when the tunnel was built, and whether it was blocking: rebuilt on change. */
  private var routed: Set<String> = emptySet()
  private var wasBlocking = false

  private val check = object : Runnable {
    override fun run() {
      refresh()
      handler.postDelayed(this, CHECK_EVERY_MS)
    }
  }

  override fun onCreate() {
    super.onCreate()
    server = BlockPageServer(this).also { it.start() }
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == ACTION_STOP) {
      teardown()
      stopSelf()
      return START_NOT_STICKY
    }
    refresh(force = intent?.action == ACTION_REFRESH)
    handler.removeCallbacks(check)
    handler.postDelayed(check, CHECK_EVERY_MS)
    return START_STICKY
  }

  override fun onRevoke() {
    // Switched off in Settings, or another VPN took over: noted for the app to show.
    BlockerStore(this).markRevoked(System.currentTimeMillis())
    teardown()
    stopSelf()
  }

  override fun onDestroy() {
    handler.removeCallbacks(check)
    teardown()
    server?.stop()
    server = null
    resolver.shutdownNow()
    super.onDestroy()
  }

  /**
   * Builds the tunnel when there's none, when the routed apps changed, or when blocking just
   * began (a new network drops connections made while it was open).
   */
  private fun refresh(force: Boolean = false) {
    val store = BlockerStore(this)
    val now = TrustedClock.now()
    val rules = store.rules(now)
    val blocking = !rules.isEmpty && !rules.isOpen(now)
    val apps = routedApps(rules)
    val stale = tun == null || apps != routed || (blocking && !wasBlocking)
    wasBlocking = blocking
    if (!stale && !force) return
    teardown()
    if (apps.isEmpty()) return
    val builder = Builder()
      .setSession("Focus Protocol blocker")
      .addAddress(ADDRESS, 32)
      .addDnsServer(DNS)
      .addRoute(DNS, 32)
      .setBlocking(true)
    var added = 0
    for (pkg in apps) {
      try {
        builder.addAllowedApplication(pkg)
        added++
      } catch (e: PackageManager.NameNotFoundException) {
        // not installed
      }
    }
    if (added == 0) return
    val fd = try {
      builder.establish()
    } catch (e: Exception) {
      Log.w(TAG, "can't start the tunnel", e)
      null
    } ?: return
    tun = fd
    VpnStats.tunnels.incrementAndGet()
    routed = apps
    store.markArmed(now)
    store.markRunning(true)
    val input = FileInputStream(fd.fileDescriptor)
    output = FileOutputStream(fd.fileDescriptor)
    thread(name = "focus-blocker-dns", isDaemon = true) {
      loop(fd, input)
      // The reader stopped while its tunnel is still the live one: nothing would answer the
      // browsers' lookups (sites hang). Build a fresh tunnel.
      if (tun === fd) handler.post { refresh(force = true) }
    }
  }

  private fun teardown() {
    try {
      tun?.close()
    } catch (e: Exception) {
      // already closed
    }
    tun = null
    output = null
    BlockerStore(this).markRunning(false)
  }

  /** The blocked apps and every browser on the phone. */
  private fun routedApps(rules: BlockRules): Set<String> {
    val installed = Browsers.query(this) + KNOWN_BROWSERS
    return (rules.apps + installed).filter { it != packageName }.toSortedSet()
  }

  private fun loop(fd: ParcelFileDescriptor, input: FileInputStream) {
    val packet = ByteArray(32767)
    while (tun === fd) {
      val n = try {
        input.read(packet)
      } catch (e: Exception) {
        break
      }
      if (n <= 0) continue
      VpnStats.packets.incrementAndGet()
      val query = Dns.parse(packet, n)
      if (query == null) {
        VpnStats.recent.addLast(describe(packet, n))
        while (VpnStats.recent.size > 12) VpnStats.recent.pollFirst()
        Dns.tcpReset(packet, n)?.let {
          VpnStats.resets.incrementAndGet()
          write(it)
        }
        continue
      }
      VpnStats.queries.incrementAndGet()
      VpnStats.lastName = query.name
      try {
        answer(query)
      } catch (e: Exception) {
        VpnStats.lastError = e.toString()
        Log.w(TAG, "query failed", e)
      }
    }
  }

  /** "udp 10.111.222.2:853 len 60": for diagnostics only. */
  private fun describe(p: ByteArray, n: Int): String {
    val v = (p[0].toInt() and 0xff) shr 4
    if (v == 6 && n >= 44) {
      val next = p[6].toInt() and 0xff
      val dst = (24..39 step 2).joinToString(":") {
        Integer.toHexString(((p[it].toInt() and 0xff) shl 8) or (p[it + 1].toInt() and 0xff))
      }
      val port = ((p[42].toInt() and 0xff) shl 8) or (p[43].toInt() and 0xff)
      return "v6 nh$next [$dst]:$port len $n"
    }
    if (v != 4 || n < 24) return "v$v len $n"
    val ihl = (p[0].toInt() and 0x0f) * 4
    val proto = when (p[9].toInt() and 0xff) { 6 -> "tcp"; 17 -> "udp"; 1 -> "icmp"; else -> "p${p[9].toInt() and 0xff}" }
    val dst = (16..19).joinToString(".") { (p[it].toInt() and 0xff).toString() }
    val port = if (n >= ihl + 4) ((p[ihl + 2].toInt() and 0xff) shl 8) or (p[ihl + 3].toInt() and 0xff) else 0
    val flags = if (proto == "tcp" && n >= ihl + 14) " f${Integer.toHexString(p[ihl + 13].toInt() and 0xff)}" else ""
    return "$proto $dst:$port len $n$flags"
  }

  private fun answer(query: DnsQuery) {
    // Never let anyone discover an encrypted resolver and go around us (DDR, RFC 9462), and tell
    // Firefox not to use its own DNS (its canary domain).
    if (query.name == "_dns.resolver.arpa" || query.name == "use-application-dns.net") {
      return reply(query, Dns.refusal(query.message))
    }
    val now = TrustedClock.now()
    val rules = BlockerStore(this).rules(now)
    if (rules.isEmpty || rules.isOpen(now)) return forward(query)
    VpnStats.refused.incrementAndGet()
    val pkgs = owner(query)
    val blockedApp = pkgs.firstOrNull { it in rules.apps }
    if (blockedApp != null) {
      reply(query, Dns.refusal(query.message))
      tell(appLabel(blockedApp), rules, now)
      return
    }
    val name = query.name
    if (name in DOH_HOSTS) return reply(query, Dns.refusal(query.message))
    val entry = rules.match("https://$name/")
    if (entry != null) {
      reply(query, Dns.refusal(query.message))
      tell(rules.displayName(entry), rules, now)
      return
    }
    forward(query)
  }

  /** The app that asked: by the connection's owner (Android 10+). */
  private fun owner(query: DnsQuery): List<String> {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return emptyList()
    val cm = getSystemService(ConnectivityManager::class.java) ?: return emptyList()
    return try {
      val uid = cm.getConnectionOwnerUid(
        OsConstants.IPPROTO_UDP,
        InetSocketAddress(InetAddress.getByAddress(query.srcAddr), query.srcPort),
        InetSocketAddress(InetAddress.getByAddress(query.dstAddr), query.dstPort),
      )
      if (uid < 0) emptyList() else packageManager.getPackagesForUid(uid)?.toList().orEmpty()
    } catch (e: Exception) {
      emptyList()
    }
  }

  /** Looked up through the phone's own resolver on the real network (this app isn't routed). */
  private fun forward(query: DnsQuery) {
    val cm = getSystemService(ConnectivityManager::class.java)
    val network = cm?.activeNetwork
    if (network == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
      VpnStats.lastError = "no network"
      VpnStats.failed.incrementAndGet()
      return reply(query, Dns.failure(query.message))
    }
    VpnStats.forwarded.incrementAndGet()
    DnsResolver.getInstance().rawQuery(
      network,
      query.message,
      DnsResolver.FLAG_EMPTY,
      resolver,
      CancellationSignal(),
      object : DnsResolver.Callback<ByteArray> {
        override fun onAnswer(answer: ByteArray, rcode: Int) {
          // Same id as asked, whatever the resolver used.
          if (answer.size >= 2) {
            answer[0] = query.message[0]
            answer[1] = query.message[1]
          }
          VpnStats.answered.incrementAndGet()
          reply(query, answer)
        }

        override fun onError(error: DnsResolver.DnsException) {
          VpnStats.failed.incrementAndGet()
          VpnStats.lastError = "resolver: ${error.code} ${error.message}"
          reply(query, Dns.failure(query.message))
        }
      },
    )
  }

  private fun reply(query: DnsQuery, message: ByteArray) = write(Dns.replyPacket(query, message))

  private fun write(packet: ByteArray) {
    val out = output ?: return
    synchronized(out) {
      try {
        out.write(packet)
      } catch (e: Exception) {
        VpnStats.lastError = "write: $e"
      }
    }
  }

  private fun appLabel(pkg: String): String = try {
    packageManager.getApplicationLabel(packageManager.getApplicationInfo(pkg, 0)).toString()
  } catch (e: Exception) {
    pkg
  }

  /** A notification, at most once a minute per name: "YouTube is blocked · opens 22:00". */
  private fun tell(name: String, rules: BlockRules, now: Long) {
    val tick = SystemClock.elapsedRealtime()
    synchronized(notified) {
      val last = notified[name]
      if (last != null && tick - last < NOTIFY_EVERY_MS) return
      notified[name] = tick
    }
    BlockerStore(this).recordHit(now, name)
    val manager = getSystemService(NotificationManager::class.java) ?: return
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      // High: it pops up over the browser, since the browser itself can only say "can't be
      // reached" (a blocked lookup); tapping it opens the block page.
      manager.createNotificationChannel(
        NotificationChannel(CHANNEL, "Blocked sites and apps", NotificationManager.IMPORTANCE_HIGH),
      )
    }
    val page = server?.url(name)
    val tap = page?.let {
      PendingIntent.getActivity(
        this,
        name.hashCode(),
        Intent(Intent.ACTION_VIEW, Uri.parse(it)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
      )
    }
    val title = "$name is blocked"
    val text = listOf(rules.opensText().replaceFirstChar { it.uppercase() }, "tap for details")
      .filter { it.isNotEmpty() }
      .joinToString(" · ")
    @Suppress("DEPRECATION")
    val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      android.app.Notification.Builder(this, CHANNEL)
    } else {
      android.app.Notification.Builder(this)
    }
    val notification = builder
      .setSmallIcon(android.R.drawable.ic_lock_idle_lock)
      .setContentTitle(title)
      .setContentText(text)
      .setCategory(android.app.Notification.CATEGORY_STATUS)
      .apply { if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) @Suppress("DEPRECATION") setPriority(android.app.Notification.PRIORITY_HIGH) }
      .setAutoCancel(true)
      .apply { if (tap != null) setContentIntent(tap) }
      .build()
    try {
      manager.notify(name.hashCode(), notification)
    } catch (e: SecurityException) {
      // notifications not allowed
    }
  }

  companion object {
    const val ACTION_REFRESH = "expo.modules.usagetracker.BLOCKER_REFRESH"
    const val ACTION_STOP = "expo.modules.usagetracker.BLOCKER_STOP"

    /** Starts it (or rebuilds it after the lists changed), when the VPN has been allowed. */
    fun refresh(context: Context) {
      if (prepare(context) != null) return
      try {
        context.startService(Intent(context, BlockerVpn::class.java).setAction(ACTION_REFRESH))
      } catch (e: Exception) {
        Log.w(TAG, "can't start the blocker", e)
      }
    }
  }
}

/**
 * Network time where the phone has it (Android 13+), carried forward on the boot clock, so
 * moving the phone's clock doesn't open the window or bring a pending change forward.
 */
internal object TrustedClock {
  private const val REFRESH_MS = 10 * 60_000L
  private var wall = -1L
  private var elapsedAt = -1L

  @Synchronized
  fun now(): Long {
    val elapsed = SystemClock.elapsedRealtime()
    if (elapsedAt < 0 || elapsed - elapsedAt > REFRESH_MS) {
      network()?.let {
        wall = it
        elapsedAt = elapsed
      }
    }
    return if (elapsedAt < 0) System.currentTimeMillis() else wall + (elapsed - elapsedAt)
  }

  private fun network(): Long? {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return null
    return try {
      SystemClock.currentNetworkTimeClock().millis()
    } catch (e: Exception) {
      null
    }
  }
}

/** What the VPN has done since it started: read over adb from the block page server's /status. */
internal object VpnStats {
  val packets = java.util.concurrent.atomic.AtomicLong()
  val queries = java.util.concurrent.atomic.AtomicLong()
  val forwarded = java.util.concurrent.atomic.AtomicLong()
  val answered = java.util.concurrent.atomic.AtomicLong()
  val failed = java.util.concurrent.atomic.AtomicLong()
  val refused = java.util.concurrent.atomic.AtomicLong()
  val tunnels = java.util.concurrent.atomic.AtomicLong()
  val resets = java.util.concurrent.atomic.AtomicLong()
  /** The last packets that weren't a plain DNS query: protocol and destination. */
  val recent = java.util.concurrent.ConcurrentLinkedDeque<String>()
  @Volatile var lastError = ""
  @Volatile var lastName = ""

  fun json(): String = org.json.JSONObject()
    .put("packets", packets.get()).put("queries", queries.get()).put("forwarded", forwarded.get())
    .put("answered", answered.get()).put("failed", failed.get()).put("refused", refused.get())
    .put("tunnels", tunnels.get()).put("resets", resets.get())
    .put("recent", org.json.JSONArray(recent.toList())).put("lastError", lastError).put("lastName", lastName)
    .toString()
}

/** Apps that open web links: the browsers. */
internal object Browsers {
  fun query(context: Context): Set<String> {
    val view = Intent(Intent.ACTION_VIEW, Uri.parse("https://example.com"))
      .addCategory(Intent.CATEGORY_BROWSABLE)
    @Suppress("DEPRECATION")
    return context.packageManager.queryIntentActivities(view, PackageManager.MATCH_ALL)
      .map { it.activityInfo.packageName }
      .toSet()
  }
}
