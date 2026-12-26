package expo.modules.fscamera

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.Log
import androidx.exifinterface.media.ExifInterface
import java.io.File
import java.io.FileOutputStream

/** A finished photo; the size is that of the upright picture. */
internal class PhotoFile(val file: File, val width: Int, val height: Int)

/** From here on the camera's own file is good enough as it is: compressing it again only costs time and detail. */
private const val KEEP_FROM = 0.9f

/**
 * Looks at the file the camera wrote and compresses it again when a lower quality is wanted. The
 * pixels stay as the sensor delivered them; which way is up is in the EXIF orientation, as in every
 * camera's files.
 */
internal fun finishPhoto(file: File, quality: Float): PhotoFile {
  val exif = ExifInterface(file)
  val turned = exif.rotationDegrees % 180 != 0
  val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
  BitmapFactory.decodeFile(file.path, bounds)
  if (bounds.outWidth <= 0 || bounds.outHeight <= 0) throw IllegalStateException("The camera wrote no readable picture")
  if (quality < KEEP_FROM) compressAgain(file, exif, quality)
  return if (turned) PhotoFile(file, bounds.outHeight, bounds.outWidth) else PhotoFile(file, bounds.outWidth, bounds.outHeight)
}

private val KEPT_TAGS = arrayOf(
  ExifInterface.TAG_ORIENTATION, ExifInterface.TAG_DATETIME, ExifInterface.TAG_DATETIME_ORIGINAL, ExifInterface.TAG_MAKE, ExifInterface.TAG_MODEL,
  ExifInterface.TAG_EXPOSURE_TIME, ExifInterface.TAG_F_NUMBER, ExifInterface.TAG_PHOTOGRAPHIC_SENSITIVITY, ExifInterface.TAG_FOCAL_LENGTH, ExifInterface.TAG_FLASH
)

/** When memory or space runs out, the original stays: a larger file is better than none. */
private fun compressAgain(file: File, exif: ExifInterface, quality: Float) {
  val smaller = File(file.path + ".tmp")
  try {
    val bitmap = BitmapFactory.decodeFile(file.path) ?: return
    val ok = FileOutputStream(smaller).use { bitmap.compress(Bitmap.CompressFormat.JPEG, (quality * 100).toInt().coerceIn(1, 100), it) }
    bitmap.recycle()
    if (!ok) return
    ExifInterface(smaller).run {
      for (tag in KEPT_TAGS) exif.getAttribute(tag)?.let { setAttribute(tag, it) }
      saveAttributes()
    }
    if (!smaller.renameTo(file)) Log.w("FsCamera", "could not replace ${file.name}")
  } catch (e: OutOfMemoryError) {
    Log.w("FsCamera", "photo kept at full quality", e)
  } catch (e: java.io.IOException) {
    Log.w("FsCamera", "photo kept at full quality", e)
  } finally {
    smaller.delete()
  }
}
