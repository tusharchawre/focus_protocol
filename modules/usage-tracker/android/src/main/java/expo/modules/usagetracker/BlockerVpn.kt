package expo.modules.usagetracker

import android.app.usage.UsageEvents
import android.app.usage.UsageStatsManager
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
import android.os.PowerManager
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
/** Page addresses, one per blocked site, that only exist inside the tunnel (TcpRelay). */
private const val PAGES = "10.111.223.0"
private const val NOTE_EVERY_MS = 60_000L
/** The same page isn't opened again within this. */
private const val SHOW_EVERY_MS = 4_000L
/** How often the foreground app is checked for a blocked one (screen on, blocking). */
private const val WATCH_MS = 1_000L
/** Browser.EXTRA_APPLICATION_ID: the browser reuses one tab for this app's pages. */
private const val APP_ID_EXTRA = "com.android.browser.application_id"
private const val CHECK_EVERY_MS = 60_000L
/** How often the paired Mac is asked for a newer blocker state, while the screen is on. */
private const val MAC_EVERY_MS = 60_000L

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
/**
 * Where a site's video comes from, when that isn't the site's own name. A tab opened during a pass
 * keeps streaming from these after blocking begins (the browser already has their addresses), so
 * their addresses are remembered while open and cut once blocking begins, and their names are
 * refused while blocked. Only media hosts: a site's own addresses are often shared (youtube.com's
 * serve Google Search too).
 */
private val MEDIA = mapOf(
  "youtube.com" to listOf("googlevideo.com"),
  "netflix.com" to listOf("nflxvideo.net"),
)
/** Media addresses kept for a day, at most this many routed. */
private const val MEDIA_KEEP_MS = 24 * 60 * 60_000L
private const val MEDIA_ROUTES = 200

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
 * the phone's own resolver. Inside the open window or a pass, everything is answered. Once
 * blocking begins, a blocked site's media servers (MEDIA) are routed in too and cut, so a video
 * started during a pass stops. It also asks the paired Mac for a newer blocker state (MacBlocker).
 * Nothing leaves the phone except those ordinary lookups and the Mac's, on the home Wi-Fi.
 */
class BlockerVpn : VpnService() {
  private var tun: ParcelFileDescriptor? = null
  private var output: FileOutputStream? = null
  private var server: BlockPageServer? = null
  private val handler = Handler(Looper.getMainLooper())
  private val resolver = Executors.newFixedThreadPool(4)
  private val notified = HashMap<String, Long>()
  private val shown = HashMap<String, Long>()
  /** The rules as of the last refresh (every 20 s and on every change). */
  @Volatile private var current: BlockRules? = null
  private var watchedUntil = 0L
  /** The routed apps when the tunnel was built, and whether it was blocking: rebuilt on change. */
  private var routed: Set<String> = emptySet()
  private var wasBlocking = false
  private var relay: TcpRelay? = null
  /** Page address (last byte) → site, and back. */
  private val pageSites = arrayOfNulls<String>(256)
  private val pageIndex = HashMap<String, Int>()
  private var nextPage = 1
  /** Media server address → when last looked up (see MEDIA). */
  private val media = java.util.concurrent.ConcurrentHashMap<String, Long>()

  private val check = object : Runnable {
    override fun run() {
      refresh()
      // Blocking may have just begun (the window closed): the foreground check starts again.
      startWatch()
      handler.postDelayed(this, CHECK_EVERY_MS)
    }
  }

  /**
   * The foreground check, once a second, only while it can matter: screen on, blocking, some
   * apps blocked. A blocked app's own lookups also trigger it at once (most apps look a name up
   * as they open), so the second is a fallback, not the usual delay.
   */
  private val watch = object : Runnable {
    override fun run() {
      try {
        checkForeground()
      } catch (e: Exception) {
        VpnStats.lastError = "watch: $e"
      }
      if (shouldWatch()) handler.postDelayed(this, WATCH_MS)
    }
  }

  /** Asks the paired Mac for a newer blocker state (a pass ended there): see MacBlocker. */
  private val macCheck = object : Runnable {
    override fun run() {
      handler.removeCallbacks(this)
      macPool.execute {
        val changed = try {
          MacBlocker.pull(this@BlockerVpn)
        } catch (e: Exception) {
          false
        }
        handler.post {
          if (changed) {
            refresh()
            startWatch()
          }
          // One chain: a run started elsewhere meanwhile is folded into this one.
          handler.removeCallbacks(this)
          if (getSystemService(PowerManager::class.java)?.isInteractive != false) {
            handler.postDelayed(this, MAC_EVERY_MS)
          }
        }
      }
    }
  }
  private val macPool = Executors.newSingleThreadExecutor()

  private val screen = object : android.content.BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
      if (intent.action == Intent.ACTION_SCREEN_OFF) {
        handler.removeCallbacks(watch)
        handler.removeCallbacks(macCheck)
      } else {
        startWatch()
        handler.post(macCheck)
      }
    }
  }

  override fun onCreate() {
    super.onCreate()
    server = BlockPageServer(this).also { it.start() }
    registerReceiver(
      screen,
      android.content.IntentFilter().apply {
        addAction(Intent.ACTION_SCREEN_ON)
        addAction(Intent.ACTION_SCREEN_OFF)
      },
    )
  }

  private fun shouldWatch(): Boolean {
    val rules = current ?: return false
    if (tun == null || rules.apps.isEmpty() || rules.isOpen(TrustedClock.now())) return false
    return getSystemService(PowerManager::class.java)?.isInteractive != false
  }

  private fun startWatch() {
    handler.removeCallbacks(watch)
    if (shouldWatch()) handler.post(watch)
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
    startWatch()
    handler.removeCallbacks(macCheck)
    handler.postDelayed(macCheck, MAC_EVERY_MS)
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
    handler.removeCallbacks(macCheck)
    handler.removeCallbacks(watch)
    try {
      unregisterReceiver(screen)
    } catch (e: Exception) {
      // not registered
    }
    teardown()
    server?.stop()
    server = null
    resolver.shutdownNow()
    macPool.shutdownNow()
    super.onDestroy()
  }

  /**
   * Builds the tunnel when there's none, when the routed apps changed, or when blocking just
   * began (the media addresses are routed in, see MEDIA).
   */
  private fun refresh(force: Boolean = false) {
    val store = BlockerStore(this)
    val now = TrustedClock.now()
    val rules = store.rules(now)
    current = rules
    val blocking = !rules.isEmpty && !rules.isOpen(now)
    val apps = routedApps(rules)
    // Rebuilt when blocking starts or stops: when it starts, the media addresses are routed in.
    val stale = tun == null || apps != routed || blocking != wasBlocking
    wasBlocking = blocking
    if (!stale && !force) return
    if (apps.isEmpty()) return teardown()
    val builder = Builder()
      .setSession("Focus Protocol blocker")
      .addAddress(ADDRESS, 32)
      .addDnsServer(DNS)
      .addRoute(DNS, 32)
      .addRoute(PAGES, 24)
      .setBlocking(true)
    if (blocking) {
      // Streams started while open now run into the tunnel and are cut (Dns.cut).
      media.entries.removeIf { it.value < now - MEDIA_KEEP_MS }
      media.entries.sortedByDescending { it.value }.take(MEDIA_ROUTES).forEach {
        try {
          builder.addRoute(it.key, 32)
        } catch (e: Exception) {
          // not an address
        }
      }
    }
    var added = 0
    for (pkg in apps) {
      try {
        builder.addAllowedApplication(pkg)
        added++
      } catch (e: PackageManager.NameNotFoundException) {
        // not installed
      }
    }
    if (added == 0) return teardown()
    // Make before break: the new tunnel replaces the old one in place, then the old is closed.
    // Closing first drops the VPN network and Android can bring it back without its routes
    // (2026-12-05: a pass rebuilt it and every browser lookup went nowhere).
    val fd = try {
      builder.establish()
    } catch (e: Exception) {
      Log.w(TAG, "can't start the tunnel", e)
      null
    } ?: return teardown()
    val old = tun
    val oldRelay = relay
    tun = fd
    try {
      old?.close()
    } catch (e: Exception) {
      // already closed
    }
    oldRelay?.close()
    VpnStats.tunnels.incrementAndGet()
    routed = apps
    store.markArmed(now)
    store.markRunning(true)
    val input = FileInputStream(fd.fileDescriptor)
    output = FileOutputStream(fd.fileDescriptor)
    relay = TcpRelay(::write, ::siteFor, ::connecting) { server?.relayPort ?: 0 }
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
    relay?.close()
    relay = null
    BlockerStore(this).markRunning(false)
  }

  /** The blocked apps and every browser on the phone. */
  private fun routedApps(rules: BlockRules): Set<String> {
    val installed = Browsers.cached(this) + KNOWN_BROWSERS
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
      if (n >= 20 && (packet[0].toInt() shr 4) == 4 && packet[16] == 10.toByte() &&
        packet[17] == 111.toByte() && packet[18] == 223.toByte()
      ) {
        // To a page address: TCP goes to the relay; anything else (QUIC) is dropped.
        if ((packet[9].toInt() and 0xff) == 6) relay?.onPacket(packet, n)
        continue
      }
      val query = Dns.parse(packet, n)
      if (query == null) {
        VpnStats.recent.addLast(describe(packet, n))
        while (VpnStats.recent.size > 12) VpnStats.recent.pollFirst()
        Dns.cut(packet, n)?.let {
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
    val pkgs = owner(query)
    val blockedApp = pkgs.firstOrNull { it in rules.apps }
    // Everything routed that isn't a blocked app is a browser.
    val browser = if (blockedApp == null) pkgs.firstOrNull() else null
    val name = query.name
    if (rules.isEmpty || rules.isOpen(now)) {
      logSite(rules, browser, name)
      return forward(query)
    }
    VpnStats.refused.incrementAndGet()
    if (blockedApp != null) {
      // No internet for it; the foreground check puts the block page over it, now.
      reply(query, Dns.refusal(query.message))
      handler.post { checkForeground() }
      note(appLabel(blockedApp), now)
      return
    }
    if (name in DOH_HOSTS || isMedia(rules, name)) return reply(query, Dns.refusal(query.message))
    val entry = rules.match("https://$name/")
    if (entry != null) {
      // The site's address is its page address: the browser shows the block page there.
      val answer = if (Dns.type(query.message) == 1) {
        Dns.address(query.message, pageAddress(name), 1)
      } else {
        Dns.empty(query.message)
      }
      reply(query, answer)
      note(rules.displayName(entry), now)
      return
    }
    logSite(rules, browser, name)
    forward(query)
  }

  /** A site a browser is about to load, for tracking (SiteLog); a private one by fingerprint. */
  /** A media host (MEDIA) of a site that's blocked whole. */
  private fun isMedia(rules: BlockRules, name: String): Boolean = MEDIA.any { (site, hosts) ->
    hosts.any { name == it || name.endsWith(".$it") } && rules.match("https://$site/") != null
  }

  private fun logSite(rules: BlockRules, browser: String?, name: String) {
    if (browser == null || name in DOH_HOSTS) return
    val hidden = rules.match("https://$name/")?.label?.takeIf { it.startsWith("#") }
    val site = hidden ?: SiteLog.registrable(name) ?: return
    SiteLog.record(this, browser, site)
  }

  @Synchronized
  private fun pageAddress(site: String): ByteArray {
    val i = pageIndex[site] ?: nextPage.also { i ->
      pageSites[i]?.let { pageIndex.remove(it) }
      pageSites[i] = site
      pageIndex[site] = i
      nextPage = if (i >= 254) 1 else i + 1
    }
    return byteArrayOf(10, 111, 223.toByte(), i.toByte())
  }

  /** The site a page address stands for, while it's blocked. */
  private fun siteFor(dst: ByteArray): String? {
    val site = synchronized(this) { pageSites[dst[3].toInt() and 0xff] } ?: return null
    val now = TrustedClock.now()
    val rules = BlockerStore(this).rules(now)
    if (rules.isEmpty || rules.isOpen(now) || rules.match("https://$site/") == null) return null
    return site
  }

  /** Logs a block, at most once a minute per name. False if it was logged just now. */
  private fun note(name: String, now: Long): Boolean {
    val tick = SystemClock.elapsedRealtime()
    synchronized(notified) {
      val last = notified[name]
      if (last != null && tick - last < NOTE_EVERY_MS) return false
      notified[name] = tick
    }
    BlockerStore(this).recordHit(now, name)
    return true
  }

  /** The app that asked: by the connection's owner (Android 10+). */
  private fun owner(query: DnsQuery): List<String> =
    owner(OsConstants.IPPROTO_UDP, query.srcAddr, query.srcPort, query.dstAddr, query.dstPort)

  private fun owner(protocol: Int, src: ByteArray, srcPort: Int, dst: ByteArray, dstPort: Int): List<String> {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return emptyList()
    val cm = getSystemService(ConnectivityManager::class.java) ?: return emptyList()
    return try {
      val uid = cm.getConnectionOwnerUid(
        protocol,
        InetSocketAddress(InetAddress.getByAddress(src), srcPort),
        InetSocketAddress(InetAddress.getByAddress(dst), dstPort),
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
          current?.let { rules ->
            if (isMedia(rules, query.name)) {
              val at = TrustedClock.now()
              for (ip in Dns.addresses(answer)) media[InetAddress.getByAddress(ip).hostAddress ?: continue] = at
            }
          }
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

  /**
   * A browser opening a blocked site's page address. Plain http gets the page right there; https
   * can't (no certificate the browser trusts), so the page opens in that same browser instead, as
   * soon as it tries, and the attempt is refused.
   */
  private fun connecting(site: String, src: ByteArray, srcPort: Int, dst: ByteArray, dstPort: Int): Boolean {
    val now = TrustedClock.now()
    val rules = current ?: BlockerStore(this).rules(now)
    val name = rules.match("https://$site/")?.let(rules::displayName) ?: site
    note(name, now)
    if (dstPort == 80) return true
    val browser = owner(OsConstants.IPPROTO_TCP, src, srcPort, dst, dstPort).firstOrNull()
    showPage(name, browser)
    return false
  }

  /** A blocked app in front: the block page goes over it. */
  private fun checkForeground() {
    val rules = current ?: return
    if (rules.apps.isEmpty() || tun == null) return
    val power = getSystemService(PowerManager::class.java)
    if (power != null && !power.isInteractive) return
    val now = TrustedClock.now()
    if (rules.isOpen(now)) return
    val usage = getSystemService(UsageStatsManager::class.java) ?: return
    val wall = System.currentTimeMillis()
    val events = usage.queryEvents(maxOf(watchedUntil, wall - 5_000) - 1_000, wall)
    val e = UsageEvents.Event()
    var front: String? = null
    var at = watchedUntil
    while (events.getNextEvent(e)) {
      // ACTIVITY_RESUMED, newer than any seen
      if (e.eventType == 1 && e.timeStamp > watchedUntil) {
        front = e.packageName
        at = e.timeStamp
      }
    }
    watchedUntil = maxOf(at, wall - 5_000)
    if (front != null && front in rules.apps) {
      val name = appLabel(front)
      note(name, now)
      showPage(name, null)
    }
  }

  /** Opens the block page in the browser, at most once every few seconds per name. */
  private fun showPage(name: String, browser: String?) {
    val tick = SystemClock.elapsedRealtime()
    synchronized(shown) {
      val last = shown[name]
      if (last != null && tick - last < SHOW_EVERY_MS) return
      shown[name] = tick
    }
    val url = server?.url(name) ?: return
    val target = browser?.takeIf { it in Browsers.cached(this) || it in KNOWN_BROWSERS } ?: preferredBrowser()
    val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url))
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      .putExtra(APP_ID_EXTRA, packageName)
    handler.post {
      try {
        startActivity(Intent(intent).apply { if (target != null) setPackage(target) })
        VpnStats.pages.incrementAndGet()
      } catch (e: Exception) {
        VpnStats.lastError = "page: $e"
        try {
          startActivity(intent)
        } catch (e2: Exception) {
          // no browser
        }
      }
    }
  }

  /** The default browser, else Brave or Chrome. */
  private fun preferredBrowser(): String? {
    val view = Intent(Intent.ACTION_VIEW, Uri.parse("https://example.com")).addCategory(Intent.CATEGORY_BROWSABLE)
    val chosen = packageManager.resolveActivity(view, PackageManager.MATCH_DEFAULT_ONLY)?.activityInfo?.packageName
    if (chosen != null && chosen != "android" && chosen in Browsers.cached(this)) return chosen
    val installed = Browsers.cached(this)
    return listOf("com.brave.browser", "com.android.chrome").firstOrNull { it in installed } ?: installed.firstOrNull()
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
  /** Browser site lookups written to SiteLog, and the last one (diagnostics). */
  val sites = java.util.concurrent.atomic.AtomicLong()
  @Volatile var lastSite = ""
  /** Block pages opened in a browser. */
  val pages = java.util.concurrent.atomic.AtomicLong()
  /** The last packets that weren't a plain DNS query: protocol and destination. */
  val recent = java.util.concurrent.ConcurrentLinkedDeque<String>()
  @Volatile var lastError = ""
  @Volatile var lastName = ""

  fun json(): String = org.json.JSONObject()
    .put("packets", packets.get()).put("queries", queries.get()).put("forwarded", forwarded.get())
    .put("answered", answered.get()).put("failed", failed.get()).put("refused", refused.get())
    .put("tunnels", tunnels.get()).put("resets", resets.get()).put("pages", pages.get()).put("sites", sites.get()).put("lastSite", lastSite)
    .put("recent", org.json.JSONArray(recent.toList())).put("lastError", lastError).put("lastName", lastName)
    .toString()
}

/** Apps that open web links: the browsers. */
internal object Browsers {
  private const val KEEP_MS = 10 * 60_000L
  private var known: Set<String>? = null
  private var knownAt = 0L

  /** The browsers, asked of Android at most every 10 minutes (it's a costly query). */
  @Synchronized
  fun cached(context: Context): Set<String> {
    val now = SystemClock.elapsedRealtime()
    known?.let { if (now - knownAt < KEEP_MS) return it }
    return query(context).also {
      known = it
      knownAt = now
    }
  }

  fun query(context: Context): Set<String> {
    val view = Intent(Intent.ACTION_VIEW, Uri.parse("https://example.com"))
      .addCategory(Intent.CATEGORY_BROWSABLE)
    @Suppress("DEPRECATION")
    return context.packageManager.queryIntentActivities(view, PackageManager.MATCH_ALL)
      .map { it.activityInfo.packageName }
      .toSet()
  }
}
