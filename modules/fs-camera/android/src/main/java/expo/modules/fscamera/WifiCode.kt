package expo.modules.fscamera

import android.content.Intent
import android.net.wifi.WifiNetworkSuggestion
import android.os.Build
import android.provider.Settings
import androidx.annotation.RequiresApi

/** The network that a code describes, for the system's own question "Save this network?". No permission needed. */
internal object WifiCode {
  /** Null when this phone has no such question (before Android 11) or the network can't be described to it. */
  fun question(ssid: String, password: String, security: String, hidden: Boolean): Intent? {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return null
    return try {
      Intent(Settings.ACTION_WIFI_ADD_NETWORKS).putParcelableArrayListExtra(Settings.EXTRA_WIFI_NETWORK_LIST, arrayListOf(network(ssid, password, security, hidden)))
    } catch (e: IllegalArgumentException) {
      null // a password that no network can have
    }
  }

  @RequiresApi(Build.VERSION_CODES.R)
  private fun network(ssid: String, password: String, security: String, hidden: Boolean): WifiNetworkSuggestion {
    val b = WifiNetworkSuggestion.Builder().setSsid(ssid).setIsHiddenSsid(hidden)
    when (security) {
      "nopass" -> Unit
      "SAE" -> b.setWpa3Passphrase(password)
      "WPA" -> b.setWpa2Passphrase(password)
      else -> throw IllegalArgumentException(security)
    }
    return b.build()
  }

  /** Saved, or known already. */
  fun saved(data: Intent?): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return false
    val results = data?.getIntegerArrayListExtra(Settings.EXTRA_WIFI_NETWORK_RESULT_LIST) ?: return true
    return results.any { it == Settings.ADD_WIFI_RESULT_SUCCESS || it == Settings.ADD_WIFI_RESULT_ALREADY_EXISTS }
  }
}
