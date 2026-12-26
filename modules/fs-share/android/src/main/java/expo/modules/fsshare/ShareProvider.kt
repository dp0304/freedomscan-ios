package expo.modules.fsshare

import android.content.ClipData
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.core.content.FileProvider
import java.io.File

/** A class of our own: two libraries with the plain FileProvider would clash in the manifest. */
class ShareProvider : FileProvider()

internal fun providerUri(context: Context, file: File, name: String): Uri =
  // The receiver sees this name, not the one of our working file.
  FileProvider.getUriForFile(context, "${context.packageName}.fsshare", file, name)

/** The share sheet for one or many files. */
internal fun shareIntent(context: Context, files: List<Pair<Uri, String>>, mime: String, title: String): Intent {
  val uris = ArrayList(files.map { it.first })
  val send = if (uris.size == 1) Intent(Intent.ACTION_SEND).putExtra(Intent.EXTRA_STREAM, uris[0]) else Intent(Intent.ACTION_SEND_MULTIPLE).putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris)
  send.type = mime
  if (title.isNotEmpty()) send.putExtra(Intent.EXTRA_SUBJECT, title).putExtra(Intent.EXTRA_TITLE, title)
  // The clip carries the permission to read all of them; the extras alone don't.
  send.clipData = ClipData.newUri(context.contentResolver, title, uris[0]).apply { uris.drop(1).forEach { addItem(ClipData.Item(it)) } }
  send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)

  // Not to ourselves.
  val own = context.packageManager.queryIntentActivities(Intent(send).setPackage(context.packageName), 0).map { ComponentName(it.activityInfo.packageName, it.activityInfo.name) }
  return Intent.createChooser(send, title.ifEmpty { null })
    .putExtra(Intent.EXTRA_EXCLUDE_COMPONENTS, own.toTypedArray())
    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
}
