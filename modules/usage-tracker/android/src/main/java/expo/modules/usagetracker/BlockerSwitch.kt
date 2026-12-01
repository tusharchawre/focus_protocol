package expo.modules.usagetracker

import android.Manifest
import android.content.ComponentName
import android.content.Context
import android.content.pm.PackageManager
import android.provider.Settings
import android.util.Log

/**
 * Whether the blocker's Accessibility service is on, and switching it back on. A force stop
 * (vivo's recents clean or battery manager) makes Android drop it from the enabled list. With
 * WRITE_SECURE_SETTINGS (granted once over adb:
 * `adb shell pm grant com.tushar.focusprotocol android.permission.WRITE_SECURE_SETTINGS`) the
 * app puts it back whenever it runs.
 */
internal object BlockerSwitch {
  private fun component(context: Context) = ComponentName(context, BlockerService::class.java)

  fun isEnabled(context: Context): Boolean {
    val enabled = Settings.Secure.getString(
      context.contentResolver,
      Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES,
    ) ?: return false
    val me = component(context)
    return enabled.split(':').any { ComponentName.unflattenFromString(it) == me }
  }

  fun canSwitch(context: Context): Boolean =
    context.checkSelfPermission(Manifest.permission.WRITE_SECURE_SETTINGS) ==
      PackageManager.PERMISSION_GRANTED

  /** Switches the service on; false if it isn't allowed to (no WRITE_SECURE_SETTINGS). */
  fun turnOn(context: Context): Boolean {
    if (isEnabled(context)) return true
    if (!canSwitch(context)) return false
    return try {
      val resolver = context.contentResolver
      val current = Settings.Secure.getString(
        resolver,
        Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES,
      ).orEmpty()
      val next = (current.split(':').filter { it.isNotBlank() } + component(context).flattenToString())
        .distinct()
        .joinToString(":")
      Settings.Secure.putString(resolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES, next)
      Settings.Secure.putInt(resolver, Settings.Secure.ACCESSIBILITY_ENABLED, 1)
      true
    } catch (e: SecurityException) {
      Log.w("Blocker", "can't switch the blocker on", e)
      false
    }
  }

  /** Back on after a force stop, but only once it has been turned on by the user (armed). */
  fun repair(context: Context) {
    if (BlockerStore(context).armedAt() > 0L && !isEnabled(context)) {
      Log.i("Blocker", "blocker was off; switching it back on: ${turnOn(context)}")
    }
  }
}
