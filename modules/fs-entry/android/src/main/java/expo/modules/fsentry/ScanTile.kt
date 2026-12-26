package expo.modules.fsentry

import android.annotation.SuppressLint
import android.app.PendingIntent
import android.content.Context
import android.os.Build
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService

/** One pull and one tap from the camera, from any app. Runs without JavaScript: the app may not be in memory. */
class ScanTile : TileService() {
  override fun onStartListening() {
    val tile = qsTile ?: return
    // A button, not a switch.
    tile.state = Tile.STATE_INACTIVE
    tile.label = saved(this).getString(LABEL, null) ?: getString(R.string.fs_entry_tile)
    tile.updateTile()
    setThere(this, true)
  }

  override fun onTileAdded() = setThere(this, true)
  override fun onTileRemoved() = setThere(this, false)

  override fun onClick() {
    // The library is private: on the lock screen the phone is unlocked first.
    if (isLocked) unlockAndRun { open() } else open()
  }

  @SuppressLint("StartActivityAndCollapseDeprecated")
  @Suppress("DEPRECATION")
  private fun open() {
    val intent = linkIntent(this, URL)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      startActivityAndCollapse(PendingIntent.getActivity(this, 0, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
    } else {
      startActivityAndCollapse(intent)
    }
  }

  companion object {
    private const val URL = "freedomscan://camera?mode=document"
    private const val LABEL = "label"
    private const val THERE = "there"
    private fun saved(context: Context) = context.getSharedPreferences("fs-entry", Context.MODE_PRIVATE)

    fun name(context: Context, label: String) = saved(context).edit().putString(LABEL, label).apply()
    fun isThere(context: Context) = saved(context).getBoolean(THERE, false)
    fun setThere(context: Context, there: Boolean) = saved(context).edit().putBoolean(THERE, there).apply()
  }
}
