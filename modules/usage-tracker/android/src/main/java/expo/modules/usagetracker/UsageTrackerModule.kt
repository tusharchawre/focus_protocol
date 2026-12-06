package expo.modules.usagetracker

import android.app.Activity
import android.app.AppOpsManager
import android.app.NotificationManager
import android.app.usage.UsageEvents
import android.app.usage.UsageStatsManager
import android.content.ActivityNotFoundException
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Canvas
import android.media.AudioManager
import android.net.Uri
import android.net.VpnService
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Process
import android.provider.Settings
import android.util.Base64
import android.util.Log
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.ByteArrayOutputStream
import java.net.NetworkInterface

private const val TAG = "UsageTracker"
private const val DAY_MS = 24L * 60 * 60 * 1000
private const val ICON_PX = 96
/** The VPN prompt's request code (turnOnBlocker). */
private const val VPN_REQUEST = 4721

// UsageEvents.Event types, as numbers so older API levels compile and run.
private const val ACTIVITY_RESUMED = 1
private const val ACTIVITY_PAUSED = 2
private const val SCREEN_INTERACTIVE = 15
private const val SCREEN_NON_INTERACTIVE = 16
private const val KEYGUARD_HIDDEN = 18
private const val DEVICE_SHUTDOWN = 26
private const val DEVICE_STARTUP = 27

/** Channels the removed First-Junk watcher made ("Tracking", "First Junk"); deleted on launch. */
private val OLD_CHANNELS = listOf("tracking", "first_junk", "blocker_alerts")

/** Interface name prefixes used for Wi-Fi hotspot, USB and Bluetooth tethering. */
private val TETHER_INTERFACES = listOf("ap", "swlan", "softap", "rndis", "bt-pan", "ncm")

/**
 * Reads Android usage events for Focus Protocol. Everything stays on the phone: events go
 * straight to the app's SQLite database through the JS sync.
 */
class UsageTrackerModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("UsageTracker")

    // The First-Junk watcher is gone (Round 6); its notification channels would otherwise stay
    // listed in Android's settings. Deleting a channel that isn't there does nothing.
    OnCreate {
      val manager = appContext.reactContext
        ?.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        OLD_CHANNELS.forEach { manager?.deleteNotificationChannel(it) }
      }
      // The blocker's VPN: up whenever the app runs, once it has been allowed (never forced on;
      // Android's own VPN prompt and switch decide).
      appContext.reactContext?.let { BlockerVpn.refresh(it) }
    }

    Function("hasUsageAccess") { hasUsageAccess() }

    Function("openUsageAccessSettings") {
      // Straight to this app's switch where the phone supports it, else the list.
      val direct = Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS)
        .setData(Uri.parse("package:${context.packageName}"))
      try {
        startActivity(direct)
      } catch (e: ActivityNotFoundException) {
        startActivity(Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS))
      }
    }

    // Async functions run off the main thread. Big ranges are read a day at a time.
    AsyncFunction("queryEvents") { fromMs: Double, toMs: Double ->
      queryEvents(fromMs.toLong(), toMs.toLong())
    }

    AsyncFunction("getApps") { packages: List<String> ->
      packages.mapNotNull { appInfo(it) }
    }

    Function("getUtilityState") {
      mapOf("hotspot" to isTethering(), "call" to isInCall())
    }

    // Blocking (BlockerVpn): the state the app saves, and what the VPN reports.
    Function("getBlocker") {
      val store = BlockerStore(context)
      val allowed = VpnService.prepare(context) == null
      mapOf(
        "state" to store.stateJson(),
        "armedAt" to store.armedAt().toDouble(),
        "aliveAt" to store.aliveAt().toDouble(),
        "enabled" to (allowed && store.running()),
        "canSwitch" to true,
        "allowed" to allowed,
        "revokedAt" to store.revokedAt().toDouble(),
        // Private DNS set to a provider ("hostname") can go around the blocker's DNS.
        "privateDns" to (Settings.Global.getString(context.contentResolver, "private_dns_mode") ?: ""),
        "hits" to store.hitsJson(),
        // "Display over other apps": lets the blocker open the block page from the background.
        "canOpenPages" to Settings.canDrawOverlays(context),
      )
    }

    // Sites the browsers looked up through the blocker's VPN (SiteLog), for tracking.
    AsyncFunction("getSiteLookups") { fromMs: Double, toMs: Double ->
      SiteLog.read(context, fromMs.toLong(), toMs.toLong()).map {
        mapOf("ts" to it.ts.toDouble(), "package" to it.pkg, "site" to it.site)
      }
    }

    // Where "Display over other apps" is allowed for this app.
    Function("allowOpeningPages") {
      startActivity(
        Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, android.net.Uri.parse("package:${context.packageName}")),
      )
    }

    Function("setBlockerState") { json: String ->
      BlockerStore(context).writeState(json)
      // New lists or apps: the tunnel is rebuilt with them.
      BlockerVpn.refresh(context)
    }

    Function("setMacPairing") { json: String? ->
      BlockerStore(context).writeMac(json)
    }

    // PageOS, the reading app (PageosBridge, src/sync/pageos.ts).
    AsyncFunction("pageosChanges") { since: Double -> PageosBridge.changes(context, since.toLong()) }
    AsyncFunction("pageosApply") { json: String -> PageosBridge.apply(context, json) }
    AsyncFunction("pageosSendFile") { hash: String, bases: List<String>, token: String ->
      PageosBridge.sendFile(context, hash, bases, token)
    }
    AsyncFunction("pageosFetchFile") { hash: String, bases: List<String>, token: String ->
      PageosBridge.fetchFile(context, hash, bases, token)
    }

    // Apps with a launcher icon, for the blocked-apps picker: package and label, by label.
    AsyncFunction("listApps") {
      val pm = context.packageManager
      val launcher = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
      @Suppress("DEPRECATION")
      pm.queryIntentActivities(launcher, 0)
        .map { it.activityInfo.packageName to it.loadLabel(pm).toString() }
        .filter { it.first != context.packageName }
        .distinctBy { it.first }
        .sortedBy { it.second.lowercase() }
        .map { mapOf("packageName" to it.first, "label" to it.second) }
    }

    // Starts the blocker's VPN; the first time, Android asks to allow it (false: asking).
    Function("turnOnBlocker") {
      val ask = VpnService.prepare(context)
      if (ask == null) {
        BlockerVpn.refresh(context)
        true
      } else {
        appContext.currentActivity?.startActivityForResult(ask, VPN_REQUEST)
        false
      }
    }

    OnActivityResult { _, payload ->
      if (payload.requestCode == VPN_REQUEST && payload.resultCode == Activity.RESULT_OK) {
        BlockerVpn.refresh(context)
      }
    }

    // The VPN settings, where Always-on keeps the blocker running after restarts.
    Function("openBlockerSettings") {
      startActivity(Intent(Settings.ACTION_VPN_SETTINGS))
    }
  }

  private fun startActivity(intent: Intent) {
    val activity = appContext.currentActivity
    if (activity != null) {
      activity.startActivity(intent)
    } else {
      context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }
  }

  private fun hasUsageAccess(): Boolean {
    val appOps = context.getSystemService(Context.APP_OPS_SERVICE) as AppOpsManager
    val op = AppOpsManager.OPSTR_GET_USAGE_STATS
    // Android 10–15 want unsafeCheckOpNoThrow; 16 (API 36) deprecates it and brings
    // checkOpNoThrow back, which is also the call before 10.
    val sdk = Build.VERSION.SDK_INT
    val mode = if (sdk >= Build.VERSION_CODES.Q && sdk < Build.VERSION_CODES.BAKLAVA) {
      @Suppress("DEPRECATION")
      appOps.unsafeCheckOpNoThrow(op, Process.myUid(), context.packageName)
    } else {
      @Suppress("DEPRECATION")
      appOps.checkOpNoThrow(op, Process.myUid(), context.packageName)
    }
    return if (mode == AppOpsManager.MODE_DEFAULT) {
      context.checkCallingOrSelfPermission(android.Manifest.permission.PACKAGE_USAGE_STATS) ==
        PackageManager.PERMISSION_GRANTED
    } else {
      mode == AppOpsManager.MODE_ALLOWED
    }
  }

  private fun kindOf(type: Int): String? = when (type) {
    ACTIVITY_RESUMED -> "app_fg"
    ACTIVITY_PAUSED -> "app_bg"
    SCREEN_INTERACTIVE -> "screen_on"
    SCREEN_NON_INTERACTIVE -> "screen_off"
    KEYGUARD_HIDDEN -> "unlock"
    DEVICE_SHUTDOWN -> "shutdown"
    DEVICE_STARTUP -> "startup"
    else -> null
  }

  private fun queryEvents(from: Long, to: Long): List<Map<String, Any?>> {
    val manager = context.getSystemService(Context.USAGE_STATS_SERVICE) as UsageStatsManager
    val result = ArrayList<Map<String, Any?>>()
    val event = UsageEvents.Event()
    var start = from
    while (start < to) {
      val end = minOf(start + DAY_MS, to)
      val events = manager.queryEvents(start, end)
      while (events.hasNextEvent()) {
        events.getNextEvent(event)
        val kind = kindOf(event.eventType) ?: continue
        val isApp = kind == "app_fg" || kind == "app_bg"
        result.add(
          mapOf(
            "kind" to kind,
            "ts" to event.timeStamp.toDouble(),
            "package" to if (isApp) event.packageName else null,
          )
        )
      }
      start = end
    }
    Log.d(TAG, "queryEvents ${result.size} events between $from and $to")
    return result
  }

  /** Label and a small PNG icon, only for apps with a launcher entry. */
  private fun appInfo(packageName: String): Map<String, Any?>? {
    val pm = context.packageManager
    return try {
      if (pm.getLaunchIntentForPackage(packageName) == null) return null
      val info = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        pm.getApplicationInfo(packageName, PackageManager.ApplicationInfoFlags.of(0))
      } else {
        @Suppress("DEPRECATION")
        pm.getApplicationInfo(packageName, 0)
      }
      mapOf(
        "packageName" to packageName,
        "label" to pm.getApplicationLabel(info).toString(),
        "icon" to iconPng(packageName),
      )
    } catch (e: PackageManager.NameNotFoundException) {
      null
    }
  }

  private fun iconPng(packageName: String): String? = try {
    val drawable = context.packageManager.getApplicationIcon(packageName)
    val bitmap = Bitmap.createBitmap(ICON_PX, ICON_PX, Bitmap.Config.ARGB_8888)
    drawable.setBounds(0, 0, ICON_PX, ICON_PX)
    drawable.draw(Canvas(bitmap))
    val out = ByteArrayOutputStream()
    bitmap.compress(Bitmap.CompressFormat.PNG, 100, out)
    bitmap.recycle()
    "data:image/png;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
  } catch (e: Exception) {
    Log.w(TAG, "icon failed for $packageName", e)
    null
  }

  /** Hotspot (or USB/Bluetooth tethering) on. No permission needed. */
  private fun isTethering(): Boolean {
    try {
      val wifi = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
      val method = wifi?.javaClass?.getDeclaredMethod("isWifiApEnabled")
      method?.isAccessible = true
      if (method?.invoke(wifi) == true) return true
    } catch (e: Throwable) {
      // Hidden API not reachable on this phone; fall back to the network interfaces.
    }
    return try {
      NetworkInterface.getNetworkInterfaces()?.toList().orEmpty().any { ni ->
        ni.isUp && TETHER_INTERFACES.any { ni.name.startsWith(it) } &&
          ni.inetAddresses.toList().isNotEmpty()
      }
    } catch (e: Throwable) {
      false
    }
  }

  /** A phone or VoIP call in progress, from the audio mode. No permission needed. */
  private fun isInCall(): Boolean {
    val audio = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    return audio.mode == AudioManager.MODE_IN_CALL ||
      audio.mode == AudioManager.MODE_IN_COMMUNICATION
  }
}
