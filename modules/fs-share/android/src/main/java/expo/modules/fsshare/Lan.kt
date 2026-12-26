package expo.modules.fsshare

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import expo.modules.fsshare.server.Address
import java.net.Inet4Address
import java.net.NetworkInterface
import java.net.SocketException

/** Addresses under which a computer nearby can reach this phone. Never mobile data, never a VPN. */
internal class Lan(context: Context) {
  private val connectivity = context.getSystemService(ConnectivityManager::class.java)

  fun addresses(): List<Address> {
    val known = known()
    val out = ArrayList<Address>()
    val all = try {
      NetworkInterface.getNetworkInterfaces()?.toList() ?: emptyList()
    } catch (e: SocketException) {
      emptyList()
    }
    for (i in all) {
      try {
        if (!i.isUp || i.isLoopback || i.isPointToPoint) continue
      } catch (e: SocketException) {
        continue
      }
      // The phone's own hotspot and a USB cable are not in the system's list of networks.
      val kind = known[i.name] ?: if (HOTSPOT.containsMatchIn(i.name)) "hotspot" else if (CABLE.containsMatchIn(i.name)) "cable" else continue
      if (kind.isEmpty()) continue
      for (a in i.inetAddresses) {
        if (a !is Inet4Address || a.isLoopbackAddress || a.isLinkLocalAddress || a.isAnyLocalAddress) continue
        // Some universities give public addresses to everyone in their Wi-Fi; elsewhere that would be a mistake.
        if (known[i.name] == null && !a.isSiteLocalAddress) continue
        out.add(Address(a.hostAddress ?: continue, kind))
      }
    }
    return out.distinctBy { it.host }.sortedBy { ORDER.indexOf(it.kind) }
  }

  /** Name of the interface → what it is; empty for networks that lead out of the house. */
  private fun known(): Map<String, String> {
    val out = HashMap<String, String>()
    @Suppress("DEPRECATION")
    for (network in connectivity?.allNetworks ?: return out) {
      val name = connectivity.getLinkProperties(network)?.interfaceName ?: continue
      val can = connectivity.getNetworkCapabilities(network) ?: continue
      out[name] = when {
        can.hasTransport(NetworkCapabilities.TRANSPORT_VPN) || can.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> ""
        can.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "wifi"
        can.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> "cable"
        else -> ""
      }
    }
    return out
  }

  private companion object {
    val ORDER = listOf("wifi", "cable", "hotspot")
    val HOTSPOT = Regex("^(ap|swlan|softap|wlan|wigig)")
    val CABLE = Regex("^(rndis|usb|ncm|eth|bt-pan)")
  }
}
