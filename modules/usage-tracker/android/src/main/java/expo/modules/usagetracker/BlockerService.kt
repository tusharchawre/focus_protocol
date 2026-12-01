package expo.modules.usagetracker

import android.accessibilityservice.AccessibilityService
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ResolveInfo
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.Browser
import android.provider.Settings
import android.util.Log
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.widget.Toast

private const val TAG = "Blocker"
private const val CHECK_EVERY_MS = 300L
private const val QUIET_MS = 1_200L
private const val GUARD_QUIET_MS = 700L
private const val STRIKE_MS = 15_000L
private const val REFRESH_MS = 10 * 60_000L
private const val CLOCK_RETRY_MS = 60_000L
private const val BLANK = "about:blank"
/** Home finishes first, or it would cover the block page opened for a blocked app. */
private const val PAGE_AFTER_HOME_MS = 600L

/** Start of the service description (res/values/blocker_strings.xml): marks its settings page. */
private const val MARKER = "blocks the sites on your blocking list"

/** Browsers whose address bar ids are known; any other app that opens web links counts too. */
private val KNOWN_BROWSERS = setOf(
  "com.brave.browser", "com.brave.browser_beta", "com.brave.browser_nightly",
  "com.android.chrome", "com.chrome.beta", "com.chrome.dev", "com.chrome.canary",
  "org.mozilla.firefox", "org.mozilla.firefox_beta", "org.mozilla.fenix",
  "com.microsoft.emmx", "com.opera.browser", "com.opera.mini.native",
  "com.sec.android.app.sbrowser", "com.duckduckgo.mobile.android", "com.vivaldi.browser",
  "com.kiwibrowser.browser", "com.vivo.browser",
)

/** Address bar view ids: Chromium (Brave, Chrome, Edge, Vivaldi, Kiwi), Firefox, Samsung, Opera, DuckDuckGo. */
private val URL_BAR_IDS = listOf(
  "url_bar", "mozac_browser_toolbar_url_view", "location_bar_edit_text", "url_field",
  "omnibarTextInput",
)

/** For other browsers: a view id with one of these, showing text, is taken as the address bar. */
private val URL_HINTS = listOf("url", "address", "location", "omnibox", "omnibar")

/** Settings, vivo's i Manager and the uninstallers: where Strict covers this app's pages. */
private val SETTINGS_BASE = setOf(
  "com.android.settings", "com.iqoo.secure", "com.vivo.permissionmanager",
  "com.android.packageinstaller", "com.google.android.packageinstaller",
)
private val INSTALLERS = setOf("com.android.packageinstaller", "com.google.android.packageinstaller")
private val LAUNCHER_BASE = setOf("com.bbk.launcher2")

/** Buttons that would switch the blocker off: force stop, uninstall, clear data, stop the service. */
private val DANGER = setOf(
  "force stop", "uninstall", "clear storage", "clear data", "deactivate", "stop", "turn off",
)

/**
 * Blocks the sites and apps on the Blocking list outside the open window. Android calls it on each
 * window change. A blocked site's tab goes to the block page (BlockPageServer, on 127.0.0.1); a
 * blocked app goes Home and the block page opens in the browser. With Strict on it also covers this app's Accessibility page, App info and
 * uninstall while sites are blocked. Nothing leaves the phone.
 */
class BlockerService : AccessibilityService() {
  private val handler = Handler(Looper.getMainLooper())
  private var store: BlockerStore? = null
  private var server: BlockPageServer? = null
  private var browsers: Set<String> = emptySet()
  private var browsersAt = -1L
  private var settingsApps: Set<String> = SETTINGS_BASE
  private var launchers: Set<String> = LAUNCHER_BASE
  private var labels: List<String> = emptyList()
  private val lastCheck = HashMap<String, Long>()
  private var strike: Strike? = null
  private var clockWall = 0L
  private var clockElapsed = -1L
  private var clockTriedAt = -1L

  /** One run of attempts at a blocked page: take it away, then Back, then Home. */
  private class Strike(val pkg: String, val at: Long) {
    var step = 0
    var quietUntil = 0L
  }

  override fun onServiceConnected() {
    super.onServiceConnected()
    val s = BlockerStore(this)
    s.markArmed(System.currentTimeMillis())
    store = s
    server = BlockPageServer(this).also { it.start() }
    settingsApps = SETTINGS_BASE +
      listOfNotNull(
        resolve(Intent(Settings.ACTION_SETTINGS)),
        resolve(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)),
      )
    launchers = LAUNCHER_BASE +
      listOfNotNull(resolve(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)))
    labels = listOf(
      applicationInfo.loadLabel(packageManager).toString(),
      getString(R.string.blocker_label),
    ).map { it.trim().lowercase() }.filter { it.isNotEmpty() }
  }

  override fun onInterrupt() {}

  override fun onDestroy() {
    handler.removeCallbacksAndMessages(null)
    server?.stop()
    server = null
    super.onDestroy()
  }

  override fun onAccessibilityEvent(event: AccessibilityEvent?) {
    val e = event ?: return
    val s = store ?: return
    val type = e.eventType
    if (type != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED &&
      type != AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED
    ) return
    val pkg = e.packageName?.toString() ?: return
    if (pkg == packageName) return
    val tick = SystemClock.elapsedRealtime()
    if (type == AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED &&
      tick - (lastCheck[pkg] ?: Long.MIN_VALUE / 2) < CHECK_EVERY_MS
    ) return
    lastCheck[pkg] = tick
    s.touch(System.currentTimeMillis())
    val now = trustedNow()
    val rules = s.rules(now)
    if (rules.isEmpty || rules.isOpen(now)) {
      strike = null
      return
    }
    try {
      when {
        pkg in rules.apps -> blockApp(pkg, rules, s, tick, now)
        isBrowser(pkg, tick) -> checkBrowser(pkg, rules, s, tick, now)
        rules.strict && (pkg in settingsApps || pkg in launchers) -> guard(pkg, rules, tick)
      }
    } catch (ex: Exception) {
      Log.w(TAG, "check failed for $pkg", ex)
    }
  }

  private fun checkBrowser(pkg: String, rules: BlockRules, s: BlockerStore, tick: Long, now: Long) {
    val last = strike
    if (last != null && last.pkg == pkg && tick < last.quietUntil) return
    val root = rootFor(pkg) ?: return
    val bar = findUrlBar(root, pkg) ?: return
    // Typing in the address bar: judged once the page is opened.
    if (bar.isFocused) return
    val entry = rules.match(bar.text?.toString() ?: return)
    if (entry == null) {
      if (last != null && last.pkg == pkg) strike = null
      return
    }
    val run = if (last == null || last.pkg != pkg || tick - last.at > STRIKE_MS) Strike(pkg, tick) else last
    strike = run
    // A private site is never named: not on the page, in the message or in the log.
    val name = rules.displayName(entry)
    val message = listOf("$name is blocked", rules.opensText())
      .filter { it.isNotEmpty() }.joinToString(" · ")
    Log.i(TAG, "blocked a site in $pkg, step ${run.step}")
    when (run.step) {
      0 -> {
        s.recordHit(now, name)
        // The tab goes to the block page (served on the phone), or about:blank without it.
        if (!leavePage(pkg, bar, server?.url(name) ?: BLANK)) {
          toast(message)
          performGlobalAction(GLOBAL_ACTION_BACK)
        }
      }
      1 -> {
        toast(message)
        performGlobalAction(GLOBAL_ACTION_BACK)
      }
      else -> performGlobalAction(GLOBAL_ACTION_HOME)
    }
    run.step++
    run.quietUntil = tick + QUIET_MS
  }

  /** Types `address` into the address bar and goes, so the tab leaves the blocked page. */
  private fun leavePage(pkg: String, bar: AccessibilityNodeInfo, address: String): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return false
    val focused = bar.performAction(AccessibilityNodeInfo.ACTION_FOCUS) ||
      bar.performAction(AccessibilityNodeInfo.ACTION_CLICK)
    if (!focused) return false
    handler.postDelayed({
      val node = rootFor(pkg)?.let { findUrlBar(it, pkg) } ?: return@postDelayed
      val args = Bundle()
      args.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, address)
      node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)
      handler.postDelayed({
        val again = rootFor(pkg)?.let { findUrlBar(it, pkg) } ?: return@postDelayed
        again.performAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_IME_ENTER.id)
      }, 150L)
    }, 200L)
    return true
  }

  /** A blocked app: Home, then the block page in the browser (one reused tab). */
  private fun blockApp(pkg: String, rules: BlockRules, s: BlockerStore, tick: Long, now: Long) {
    val last = strike
    if (last != null && last.pkg == pkg && tick < last.quietUntil) return
    val run = if (last == null || last.pkg != pkg || tick - last.at > STRIKE_MS) Strike(pkg, tick) else last
    strike = run
    Log.i(TAG, "blocked app $pkg, step ${run.step}")
    performGlobalAction(GLOBAL_ACTION_HOME)
    if (run.step == 0) {
      val name = appLabel(pkg)
      s.recordHit(now, name)
      handler.postDelayed({ showPage(name, rules) }, PAGE_AFTER_HOME_MS)
    }
    run.step++
    run.quietUntil = tick + QUIET_MS
  }

  private fun showPage(name: String, rules: BlockRules) {
    val url = server?.url(name)
    val message = listOf("$name is blocked", rules.opensText()).filter { it.isNotEmpty() }.joinToString(" · ")
    if (url == null) {
      toast(message)
      return
    }
    val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url))
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      .putExtra(Browser.EXTRA_APPLICATION_ID, packageName)
      .putExtra(Browser.EXTRA_CREATE_NEW_TAB, false)
    try {
      startActivity(intent)
    } catch (e: Exception) {
      Log.w(TAG, "can't open the block page", e)
      toast(message)
    }
  }

  private fun appLabel(pkg: String): String = try {
    packageManager.getApplicationLabel(packageManager.getApplicationInfo(pkg, 0)).toString()
  } catch (e: PackageManager.NameNotFoundException) {
    pkg
  }

  /** Strict: leaves this app's Accessibility page, App info and uninstall screens. */
  private fun guard(pkg: String, rules: BlockRules, tick: Long) {
    val last = strike
    if (last != null && last.pkg == pkg && tick < last.quietUntil) return
    val root = rootFor(pkg) ?: return
    val texts = ArrayList<String>()
    collectTexts(root, texts, 0)
    val ours = texts.any { t -> labels.any { t.contains(it) } }
    val risky = ours && when (pkg) {
      in INSTALLERS -> true
      in launchers -> texts.any { it.contains("uninstall") }
      else -> texts.any { it.contains(MARKER) || it in DANGER || it.contains("uninstall") }
    }
    if (!risky) {
      if (last != null && last.pkg == pkg) strike = null
      return
    }
    val run = if (last == null || last.pkg != pkg || tick - last.at > STRIKE_MS) Strike(pkg, tick) else last
    strike = run
    if (run.step == 0) {
      toast(listOf("Locked", rules.opensText()).filter { it.isNotEmpty() }.joinToString(" · "))
    }
    performGlobalAction(if (run.step < 2) GLOBAL_ACTION_BACK else GLOBAL_ACTION_HOME)
    run.step++
    run.quietUntil = tick + GUARD_QUIET_MS
  }

  private fun rootFor(pkg: String): AccessibilityNodeInfo? {
    val active = rootInActiveWindow
    if (active != null && active.packageName?.toString() == pkg) return active
    for (window in windows) {
      val root = window.root ?: continue
      if (root.packageName?.toString() == pkg) return root
    }
    return null
  }

  private fun findUrlBar(root: AccessibilityNodeInfo, pkg: String): AccessibilityNodeInfo? {
    for (id in URL_BAR_IDS) {
      val hit = root.findAccessibilityNodeInfosByViewId("$pkg:id/$id")
        ?.firstOrNull { !it.text.isNullOrEmpty() }
      if (hit != null) return hit
    }
    return searchUrlBar(root, 0, IntArray(1))
  }

  /** Breadth-limited search for an address bar by view id; never looks inside the page. */
  private fun searchUrlBar(node: AccessibilityNodeInfo, depth: Int, seen: IntArray): AccessibilityNodeInfo? {
    if (depth > 25 || seen[0]++ > 400) return null
    if (node.className?.toString() == "android.webkit.WebView") return null
    val id = node.viewIdResourceName?.lowercase()
    if (id != null && !node.text.isNullOrEmpty() && URL_HINTS.any { id.contains(it) }) return node
    for (i in 0 until node.childCount) {
      val child = node.getChild(i) ?: continue
      val found = searchUrlBar(child, depth + 1, seen)
      if (found != null) return found
    }
    return null
  }

  private fun collectTexts(node: AccessibilityNodeInfo, out: MutableList<String>, depth: Int) {
    if (depth > 30 || out.size > 600) return
    node.text?.toString()?.trim()?.lowercase()?.takeIf { it.isNotEmpty() }?.let(out::add)
    node.contentDescription?.toString()?.trim()?.lowercase()?.takeIf { it.isNotEmpty() }?.let(out::add)
    for (i in 0 until node.childCount) {
      val child = node.getChild(i) ?: continue
      collectTexts(child, out, depth + 1)
    }
  }

  private fun isBrowser(pkg: String, tick: Long): Boolean {
    if (pkg in KNOWN_BROWSERS) return true
    if (browsersAt < 0 || tick - browsersAt > REFRESH_MS) {
      browsers = queryBrowsers()
      browsersAt = tick
    }
    return pkg in browsers
  }

  /** Apps that open any web link. */
  private fun queryBrowsers(): Set<String> {
    val intent = Intent(Intent.ACTION_VIEW, Uri.parse("https://example.com/"))
      .addCategory(Intent.CATEGORY_BROWSABLE)
    val list: List<ResolveInfo> = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      packageManager.queryIntentActivities(
        intent,
        PackageManager.ResolveInfoFlags.of(PackageManager.MATCH_ALL.toLong()),
      )
    } else {
      @Suppress("DEPRECATION")
      packageManager.queryIntentActivities(intent, PackageManager.MATCH_ALL)
    }
    return list.mapNotNull { it.activityInfo?.packageName }
      .filter { it != packageName && it != "android" }
      .toSet()
  }

  private fun resolve(intent: Intent): String? {
    val info: ResolveInfo? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      packageManager.resolveActivity(
        intent,
        PackageManager.ResolveInfoFlags.of(PackageManager.MATCH_DEFAULT_ONLY.toLong()),
      )
    } else {
      @Suppress("DEPRECATION")
      packageManager.resolveActivity(intent, PackageManager.MATCH_DEFAULT_ONLY)
    }
    val pkg = info?.activityInfo?.packageName ?: return null
    return if (pkg == "android") null else pkg
  }

  /**
   * Network time where the phone has it (Android 13+), carried forward on the boot clock, so
   * moving the phone's clock doesn't open the window or bring a pending change forward.
   */
  private fun trustedNow(): Long {
    val elapsed = SystemClock.elapsedRealtime()
    val stale = clockElapsed < 0 || elapsed - clockElapsed > REFRESH_MS
    if (stale && (clockTriedAt < 0 || elapsed - clockTriedAt > CLOCK_RETRY_MS)) {
      clockTriedAt = elapsed
      networkTime()?.let {
        clockWall = it
        clockElapsed = elapsed
      }
    }
    return if (clockElapsed < 0) System.currentTimeMillis() else clockWall + (elapsed - clockElapsed)
  }

  private fun networkTime(): Long? {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return null
    return try {
      SystemClock.currentNetworkTimeClock().millis()
    } catch (e: Exception) {
      null
    }
  }

  private fun toast(text: String) {
    Toast.makeText(applicationContext, text, Toast.LENGTH_SHORT).show()
  }
}
