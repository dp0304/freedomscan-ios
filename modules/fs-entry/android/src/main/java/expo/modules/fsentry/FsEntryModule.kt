package expo.modules.fsentry

import android.app.StatusBarManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.drawable.Icon
import android.net.Uri
import android.os.Build
import android.view.WindowManager
import androidx.core.content.pm.ShortcutInfoCompat
import androidx.core.content.pm.ShortcutManagerCompat
import androidx.core.graphics.drawable.IconCompat
import androidx.core.view.WindowCompat
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record

class EntryItem : Record {
  /** Also names the picture. */
  @Field val id: String = ""
  @Field val label: String = ""
  @Field val url: String = ""
}

/** `src/native/entry.ts` is the other side of this: names and answers must match. */
class FsEntryModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  private var hidden = false

  /** The picture among the recent apps shows what was open last, also while the app itself is locked. */
  private fun hideInRecents() {
    val activity = appContext.currentActivity ?: return
    activity.runOnUiThread {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        activity.setRecentsScreenshotEnabled(!hidden)
      } else if (hidden) {
        // Before Android 13 only a window that nobody can take a picture of has none there.
        activity.window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
      } else {
        activity.window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
      }
    }
  }

  private var buttons: Pair<Boolean, Boolean>? = null

  /** The three buttons (or the line) of the system at the bottom: dark on a pale screen, light on a dark bar. */
  private fun paintButtons() {
    val (dark, veil) = buttons ?: return
    val activity = appContext.currentActivity ?: return
    activity.runOnUiThread {
      val window = activity.window
      // The veil of the system keeps the buttons readable over a list. Over a bar of the app's own it would be a pale stripe.
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) window.isNavigationBarContrastEnforced = veil
      WindowCompat.getInsetsController(window, window.decorView).isAppearanceLightNavigationBars = dark
    }
  }

  override fun definition() = ModuleDefinition {
    Name("FsEntry")

    // As installed: the development app has another name than app.json says.
    Constant("packageName") { context.packageName }

    // The menu on the app's icon, in the language of the app (which need not be that of the phone).
    AsyncFunction("setShortcuts") { items: List<EntryItem> ->
      val list = items.take(ShortcutManagerCompat.getMaxShortcutCountPerActivity(context)).mapIndexed { i, item ->
        ShortcutInfoCompat.Builder(context, item.id)
          .setShortLabel(item.label)
          .setIcon(IconCompat.createWithResource(context, PICTURES[item.id] ?: R.drawable.fs_entry_scan))
          .setIntent(linkIntent(context, item.url))
          .setRank(i)
          .build()
      }
      ShortcutManagerCompat.setDynamicShortcuts(context, list)
    }

    Function("hideInRecents") { on: Boolean ->
      if (on != hidden) {
        hidden = on
        hideInRecents()
      }
    }
    // A new activity (another language, another display size) knows nothing of it.
    OnActivityEntersForeground {
      if (hidden) hideInRecents()
      paintButtons()
    }

    Function("systemButtons") { dark: Boolean, veil: Boolean ->
      buttons = Pair(dark, veil)
      paintButtons()
    }

    // The home-screen widget, in the words of the app, too.
    Function("nameWidget") { words: Map<String, String> -> ScanWidget.name(context, words) }
    Function("hasWidget") { ScanWidget.isThere(context) }
    Function("canOfferWidget") { ScanWidget.canOffer(context) }
    AsyncFunction("offerWidget") { ScanWidget.offer(context) }

    // The library in the file picker of the system. No folder: nothing is seen from outside.
    AsyncFunction("shareLibrary") { folder: String?, closed: List<String> -> LibraryProvider.share(context, folder, closed) }

    Function("nameTile") { label: String -> ScanTile.name(context, label) }
    Function("hasTile") { ScanTile.isThere(context) }
    // Older versions can only add a tile by hand: pull down, pencil, drag.
    Constant("canOfferTile") { Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU }
    AsyncFunction("offerTile") { label: String, promise: Promise ->
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
        promise.resolve(false)
        return@AsyncFunction
      }
      val bar = context.getSystemService(StatusBarManager::class.java)
      bar.requestAddTileService(ComponentName(context, ScanTile::class.java), label, Icon.createWithResource(context, R.drawable.fs_entry_tile), context.mainExecutor) { answer ->
        val there = answer == StatusBarManager.TILE_ADD_REQUEST_RESULT_TILE_ADDED || answer == StatusBarManager.TILE_ADD_REQUEST_RESULT_TILE_ALREADY_ADDED
        if (there) ScanTile.setThere(context, true)
        promise.resolve(there)
      }
    }
  }

  private companion object {
    val PICTURES = mapOf(
      "scan" to R.drawable.fs_entry_scan,
      "id_card" to R.drawable.fs_entry_id_card,
      "text" to R.drawable.fs_entry_text,
      "qr_scan" to R.drawable.fs_entry_qr_scan,
    )
  }
}

/** Opens one of the app's own addresses, always in this app: another one could claim the same scheme. */
internal fun linkIntent(context: Context, url: String): Intent =
  Intent(Intent.ACTION_VIEW, Uri.parse(url))
    .setComponent(context.packageManager.getLaunchIntentForPackage(context.packageName)?.component)
    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
