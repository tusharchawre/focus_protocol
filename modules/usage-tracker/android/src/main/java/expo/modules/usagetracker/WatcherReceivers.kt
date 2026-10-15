package expo.modules.usagetracker

import android.app.NotificationManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** Starts the First-Junk watcher after a reboot or an app update, if it's on. */
class BootReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val action = intent.action
    if (action != Intent.ACTION_BOOT_COMPLETED && action != Intent.ACTION_MY_PACKAGE_REPLACED) return
    if (WatcherStore(context).config()?.enabled == true) FirstJunkService.start(context)
  }
}

/**
 * "Not Junk" on the nudge: kept for JS to save as a junk_override (JS may not be running), and
 * the nudge goes away.
 */
class NudgeActionReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action != ACTION_NOT_JUNK) return
    val day = intent.getStringExtra("day") ?: return
    val app = intent.getStringExtra("app") ?: return
    val start = intent.getLongExtra("sessionStart", 0L)
    WatcherStore(context).addPendingNotJunk(PendingNotJunk(day, app, start))
    (context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager)
      .cancel(FirstJunkService.NUDGE_ID)
  }

  companion object {
    const val ACTION_NOT_JUNK = "expo.modules.usagetracker.NOT_JUNK"
  }
}
