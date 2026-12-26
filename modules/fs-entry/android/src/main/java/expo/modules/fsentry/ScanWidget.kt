package expo.modules.fsentry

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.os.Bundle
import android.widget.RemoteViews

/**
 * The scanner on the home screen: one wide button for the camera and three small ones. Made narrow, only the wide one
 * is left. Runs without JavaScript; the words are the app's (`name`), which need not speak the phone's language.
 */
class ScanWidget : AppWidgetProvider() {
  override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
    for (id in ids) draw(context, manager, id, manager.getAppWidgetOptions(id))
  }

  override fun onAppWidgetOptionsChanged(context: Context, manager: AppWidgetManager, id: Int, options: Bundle) = draw(context, manager, id, options)

  companion object {
    /** The buttons, called like the tools: the address each opens, its place in the layout and its word there. */
    private class Way(val id: String, val url: String, val button: Int, val word: Int, val text: Int)
    private val WAYS = listOf(
      Way("scan", "freedomscan://camera?mode=document", R.id.fs_entry_scan, R.id.fs_entry_scan_word, R.string.fs_entry_tile),
      Way("id_card", "freedomscan://camera?mode=id_card", R.id.fs_entry_id_card, R.id.fs_entry_id_card_word, R.string.fs_entry_id_card),
      Way("text", "freedomscan://camera?mode=document&then=text", R.id.fs_entry_text, R.id.fs_entry_text_word, R.string.fs_entry_text),
      Way("qr_scan", "freedomscan://tools/qr", R.id.fs_entry_qr_scan, R.id.fs_entry_qr_scan_word, R.string.fs_entry_qr_scan),
    )
    /** Below this (dp) there is room for one button. */
    private const val NARROW = 230

    private fun saved(context: Context) = context.getSharedPreferences("fs-entry", Context.MODE_PRIVATE)
    private fun own(context: Context) = ComponentName(context, ScanWidget::class.java)

    fun isThere(context: Context): Boolean = AppWidgetManager.getInstance(context).getAppWidgetIds(own(context)).isNotEmpty()
    fun canOffer(context: Context): Boolean = AppWidgetManager.getInstance(context).isRequestPinAppWidgetSupported
    /** The launcher asks whether it may be put there. */
    fun offer(context: Context): Boolean = canOffer(context) && AppWidgetManager.getInstance(context).requestPinAppWidget(own(context), null, null)

    fun name(context: Context, words: Map<String, String>) {
      val was = saved(context)
      if (words.all { (id, word) -> was.getString("widget-$id", null) == word }) return
      was.edit().apply { for ((id, word) in words) putString("widget-$id", word) }.apply()
      val manager = AppWidgetManager.getInstance(context)
      for (id in manager.getAppWidgetIds(own(context))) draw(context, manager, id, manager.getAppWidgetOptions(id))
    }

    private fun draw(context: Context, manager: AppWidgetManager, id: Int, options: Bundle) {
      val narrow = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, NARROW) < NARROW
      val views = RemoteViews(context.packageName, if (narrow) R.layout.fs_entry_widget_narrow else R.layout.fs_entry_widget)
      for ((i, way) in WAYS.withIndex()) {
        if (narrow && i > 0) break
        val word = saved(context).getString("widget-${way.id}", null) ?: context.getString(way.text)
        views.setTextViewText(way.word, word)
        views.setContentDescription(way.button, word)
        views.setOnClickPendingIntent(way.button, PendingIntent.getActivity(context, 100 + i, linkIntent(context, way.url), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
      }
      manager.updateAppWidget(id, views)
    }
  }
}
