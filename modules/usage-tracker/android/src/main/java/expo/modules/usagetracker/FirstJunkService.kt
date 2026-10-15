package expo.modules.usagetracker

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.app.usage.UsageStatsManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ApplicationInfo
import android.content.pm.ServiceInfo
import android.media.AudioManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.util.Log

private const val TAG = "FirstJunkWatcher"

/**
 * Notices the day's First Junk as it happens. While the screen is on it looks at the app in
 * front every few seconds; with the screen off it does nothing (no wake locks, no polling).
 * When First Junk would be a Slip it posts one nudge; an Earned one is noted silently. Then it
 * idles until the next logical day. Awareness only: nothing is ever blocked.
 */
class FirstJunkService : Service() {
  private val handler = Handler(Looper.getMainLooper())
  private lateinit var store: WatcherStore
  private var tracker: ForegroundTracker? = null
  private var polling = false

  private val screen = object : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
      when (intent.action) {
        Intent.ACTION_SCREEN_ON -> startPolling()
        Intent.ACTION_SCREEN_OFF -> stopPolling()
      }
    }
  }

  private val poll = object : Runnable {
    override fun run() {
      if (!polling) return
      val delay = tick()
      if (polling) handler.postDelayed(this, delay)
    }
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    store = WatcherStore(this)
    createChannels(this)
    val notification = trackingNotification()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      startForeground(TRACKING_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
    } else {
      startForeground(TRACKING_ID, notification)
    }
    val filter = IntentFilter().apply {
      addAction(Intent.ACTION_SCREEN_ON)
      addAction(Intent.ACTION_SCREEN_OFF)
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      // System broadcasts still arrive; nothing else can send to it.
      registerReceiver(screen, filter, Context.RECEIVER_NOT_EXPORTED)
    } else {
      registerReceiver(screen, filter)
    }
    val power = getSystemService(Context.POWER_SERVICE) as PowerManager
    if (power.isInteractive) startPolling()
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (store.config()?.enabled != true) {
      stopSelf()
      return START_NOT_STICKY
    }
    // New config or day state from JS: look again now.
    val power = getSystemService(Context.POWER_SERVICE) as PowerManager
    if (power.isInteractive) startPolling()
    return START_STICKY
  }

  override fun onDestroy() {
    stopPolling()
    try {
      unregisterReceiver(screen)
    } catch (e: IllegalArgumentException) {
      // Not registered.
    }
    super.onDestroy()
  }

  private fun startPolling() {
    if (polling) return
    polling = true
    handler.post(poll)
  }

  private fun stopPolling() {
    polling = false
    handler.removeCallbacks(poll)
  }

  /** One look at the app in front. Returns the delay until the next look. */
  private fun tick(): Long {
    val config = store.config()
    if (config == null || !config.enabled) {
      stopPolling()
      stopSelf()
      return 0
    }
    val delay = config.pollSec * 1000L
    val now = System.currentTimeMillis()
    val clock = DayClock(config.timeZone, config.boundaryHour)
    val day = clock.dayOf(now)
    if (store.idleDay == day) {
      // Decided for today; the next screen-on after the boundary starts again.
      stopPolling()
      return delay
    }
    val polls = store.countPoll(day)
    if (isDebuggable() && polls % 60 == 0) Log.d(TAG, "polls today: $polls")

    val manager = getSystemService(Context.USAGE_STATS_SERVICE) as UsageStatsManager
    val front = (tracker ?: ForegroundTracker(manager).also { tracker = it }).front(now)
      ?: return delay
    val today = store.day()?.takeIf { it.day == day }
    val input = NudgeInput(
      now = now,
      isJunk = front.app in config.junkApps,
      isBrowser = front.app in config.browsers,
      sessionStart = front.sessionStart,
      graceMin = config.graceMin,
      dayStart = clock.dayStart(day),
      dayEnd = clock.dayEnd(day),
      // JS hasn't run since the day began: assume the wake target, judge nothing before it.
      wakeAt = today?.wakeAt,
      assumedWakeAt = clock.timeOn(day, config.wakeTarget),
      freeBlocks = clock.rangeInDay(day, config.freeBlockStart, config.freeBlockEnd),
      inCall = inCall(),
      dayType = today?.dayType ?: "normal",
      decided = today?.decided ?: false,
      focus = today?.focus ?: emptyList(),
      focusMinutesBeforeChill = config.focusMinutesBeforeChill,
      earnedAfterWakeMin = config.earnedAfterWakeMin,
    )
    when (SlipRule.decide(input)) {
      NudgeDecision.WAIT -> return delay
      NudgeDecision.IDLE -> Log.d(TAG, "idle for $day")
      NudgeDecision.EARNED -> Log.d(TAG, "First Junk earned: ${front.app}")
      NudgeDecision.SLIP -> nudge(front, day, clock, input)
    }
    store.idleDay = day
    stopPolling()
    return delay
  }

  private fun nudge(front: FrontApp, day: String, clock: DayClock, input: NudgeInput) {
    val label = appLabel(front.app)
    val focusBefore = input.focus.filter { it.end <= front.sessionStart }.sumOf { it.minutes }
    val title = "FIRST JUNK · $label · ${clock.clock(front.sessionStart)} · ${focusBefore}m focus"
    val open = PendingIntent.getActivity(
      this, 1,
      Intent(Intent.ACTION_VIEW, Uri.parse(checkLink(front, day)))
        .setPackage(packageName)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
    val notJunk = PendingIntent.getBroadcast(
      this, 2,
      Intent(this, NudgeActionReceiver::class.java)
        .setAction(NudgeActionReceiver.ACTION_NOT_JUNK)
        .putExtra("day", day)
        .putExtra("app", front.app)
        .putExtra("sessionStart", front.sessionStart),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
    val notification = builder(NUDGE_CHANNEL)
      .setSmallIcon(applicationInfo.icon)
      .setContentTitle(title)
      .setContentIntent(open)
      .setAutoCancel(true)
      .setCategory(Notification.CATEGORY_REMINDER)
      .addAction(Notification.Action.Builder(null, "Open", open).build())
      .addAction(Notification.Action.Builder(null, "Not Junk", notJunk).build())
      .build()
    (getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager)
      .notify(NUDGE_ID, notification)
    Log.d(TAG, "nudged: $title")
  }

  private fun checkLink(front: FrontApp, day: String) =
    "focusprotocol://phone-on-check?app=${Uri.encode(front.app)}" +
      "&at=${front.sessionStart}&day=${Uri.encode(day)}"

  private fun trackingNotification(): Notification {
    val launch = packageManager.getLaunchIntentForPackage(packageName)
    val open = launch?.let {
      PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_IMMUTABLE)
    }
    return builder(TRACKING_CHANNEL)
      .setSmallIcon(applicationInfo.icon)
      .setContentTitle("Focus Protocol · tracking")
      .setOngoing(true)
      .setShowWhen(false)
      .apply { if (open != null) setContentIntent(open) }
      .build()
  }

  @Suppress("DEPRECATION")
  private fun builder(channel: String): Notification.Builder =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) Notification.Builder(this, channel)
    else Notification.Builder(this)

  private fun appLabel(app: String): String = try {
    val info = packageManager.getApplicationInfo(app, 0)
    packageManager.getApplicationLabel(info).toString()
  } catch (e: Exception) {
    app.substringAfterLast('.')
  }

  private fun inCall(): Boolean {
    val audio = getSystemService(Context.AUDIO_SERVICE) as AudioManager
    return audio.mode == AudioManager.MODE_IN_CALL ||
      audio.mode == AudioManager.MODE_IN_COMMUNICATION
  }

  private fun isDebuggable() = (applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0

  companion object {
    const val TRACKING_CHANNEL = "tracking"
    const val NUDGE_CHANNEL = "first_junk"
    const val TRACKING_ID = 4100
    const val NUDGE_ID = 4101

    /** The silent ongoing channel and the nudge channel. */
    fun createChannels(context: Context) {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
      val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      manager.createNotificationChannel(
        NotificationChannel(TRACKING_CHANNEL, "Tracking", NotificationManager.IMPORTANCE_MIN).apply {
          description = "Shown while Focus Protocol watches for the day's first Junk"
          setShowBadge(false)
        },
      )
      manager.createNotificationChannel(
        NotificationChannel(NUDGE_CHANNEL, "First Junk", NotificationManager.IMPORTANCE_HIGH).apply {
          description = "Once a day, when the first Junk comes before work is done"
        },
      )
    }

    /** Starts the watcher (it stops itself if the config says it's off). */
    fun start(context: Context) {
      val intent = Intent(context, FirstJunkService::class.java)
      try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.startForegroundService(intent)
        else context.startService(intent)
      } catch (e: Exception) {
        // Android refuses to start it from the background in some states; the next launch will.
        Log.w(TAG, "couldn't start the watcher", e)
      }
    }

    fun stop(context: Context) {
      context.stopService(Intent(context, FirstJunkService::class.java))
    }
  }
}
