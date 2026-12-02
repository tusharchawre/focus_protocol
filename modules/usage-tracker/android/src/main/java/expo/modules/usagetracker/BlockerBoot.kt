package expo.modules.usagetracker

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** After a restart (or an app update), the blocker's VPN starts again if it was allowed. */
class BlockerBoot : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    BlockerVpn.refresh(context)
  }
}
