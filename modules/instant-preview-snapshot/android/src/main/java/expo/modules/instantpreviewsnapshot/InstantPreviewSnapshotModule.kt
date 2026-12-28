package expo.modules.instantpreviewsnapshot

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.net.Uri
import android.os.Bundle
import android.provider.Settings
import android.view.View
import android.view.ViewGroup
import androidx.camera.view.PreviewView
import androidx.exifinterface.media.ExifInterface
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import java.io.File
import java.io.FileOutputStream
import java.security.MessageDigest
import java.util.Locale
import java.util.UUID

class InstantPreviewSnapshotModule : Module() {
  private val moduleScope = CoroutineScope(Dispatchers.IO + SupervisorJob())

  override fun definition() = ModuleDefinition {
    Name("InstantPreviewSnapshot")

    OnDestroy {
      moduleScope.cancel()
    }

    AsyncFunction("getDeviceUidAsync") { promise: Promise ->
      try {
        val context = appContext.reactContext ?: appContext.currentActivity
        if (context == null) {
          promise.resolve(null)
          return@AsyncFunction
        }
        val androidId = Settings.Secure.getString(
          context.contentResolver,
          Settings.Secure.ANDROID_ID
        )?.trim()?.lowercase(Locale.US)
        if (
          androidId.isNullOrEmpty() ||
          androidId == "9774d56d682e549c" ||
          androidId.length < 8 ||
          androidId.all { it == '0' }
        ) {
          promise.resolve(null)
          return@AsyncFunction
        }
        val digest = MessageDigest.getInstance("SHA-256")
          .digest("click-device-uid:$androidId".toByteArray(Charsets.UTF_8))
        val hex = digest.joinToString("") { "%02x".format(it) }.take(24)
        promise.resolve("and_$hex")
      } catch (_: Throwable) {
        promise.resolve(null)
      }
    }

    AsyncFunction("capturePreviewAsync") { viewTag: Int?, promise: Promise ->
      val activity = appContext.currentActivity
      if (activity == null || activity.isFinishing || activity.isDestroyed) {
        promise.resolve(null)
        return@AsyncFunction
      }
      val context = appContext.reactContext ?: activity

      activity.runOnUiThread {
        try {
          if (activity.isFinishing || activity.isDestroyed) {
            promise.resolve(null)
            return@runOnUiThread
          }

          val taggedView = viewTag?.let { tag ->
            runCatching { appContext.findView<View>(tag) }.getOrNull()
          }
          val previewView = findPreviewView(taggedView)
            ?: findPreviewView(activity.window?.decorView)

          if (
            previewView == null ||
            !previewView.isAttachedToWindow ||
            previewView.previewStreamState.value != PreviewView.StreamState.STREAMING
          ) {
            promise.resolve(null)
            return@runOnUiThread
          }

          val bitmap = previewView.bitmap
          if (bitmap == null || bitmap.width <= 0 || bitmap.height <= 0) {
            bitmap?.let { if (!it.isRecycled) it.recycle() }
            promise.resolve(null)
            return@runOnUiThread
          }

          val rawWidth = bitmap.width
          val rawHeight = bitmap.height

          moduleScope.launch {
            var scaledBitmap: Bitmap? = null
            try {
              val maxDim = 720
              val longSide = maxOf(rawWidth, rawHeight)
              val targetBitmap = if (longSide > maxDim) {
                val scale = maxDim.toFloat() / longSide.toFloat()
                val targetW = maxOf(1, (rawWidth * scale).toInt())
                val targetH = maxOf(1, (rawHeight * scale).toInt())
                scaledBitmap = Bitmap.createScaledBitmap(bitmap, targetW, targetH, true)
                scaledBitmap ?: bitmap
              } else {
                bitmap
              }

              val outFile = File(
                context.cacheDir,
                "click_preview_${UUID.randomUUID()}.jpg"
              )
              FileOutputStream(outFile).use { stream ->
                targetBitmap.compress(Bitmap.CompressFormat.JPEG, 75, stream)
              }
              val result = Bundle().apply {
                putString("uri", Uri.fromFile(outFile).toString())
                putInt("width", targetBitmap.width)
                putInt("height", targetBitmap.height)
              }
              promise.resolve(result)
            } catch (_: Throwable) {
              promise.resolve(null)
            } finally {
              scaledBitmap?.let { sb ->
                if (sb !== bitmap && !sb.isRecycled) {
                  sb.recycle()
                }
              }
              if (!bitmap.isRecycled) {
                bitmap.recycle()
              }
            }
          }
        } catch (_: Throwable) {
          promise.resolve(null)
        }
      }
    }

    AsyncFunction("flipJpegHorizontalAsync") { sourceUri: String, destUri: String, promise: Promise ->
      moduleScope.launch {
        var sourceBitmap: Bitmap? = null
        var transformedBitmap: Bitmap? = null
        try {
          val sourceFile = resolveLocalFile(sourceUri)
          val destFile = resolveLocalFile(destUri)
          if (!sourceFile.exists()) {
            promise.reject("ERR_SOURCE_MISSING", "Source JPEG does not exist.", null)
            return@launch
          }
          destFile.parentFile?.mkdirs()

          val exif = ExifInterface(sourceFile.absolutePath)
          val orientation = exif.getAttributeInt(
            ExifInterface.TAG_ORIENTATION,
            ExifInterface.ORIENTATION_NORMAL
          )

          sourceBitmap = BitmapFactory.decodeFile(sourceFile.absolutePath)
          val decoded = sourceBitmap
          if (decoded == null) {
            promise.reject("ERR_DECODE_FAILED", "Failed to decode source JPEG.", null)
            return@launch
          }

          val matrix = Matrix().apply {
            val angle = exifRotationDegrees(orientation)
            if (angle != 0f) {
              postRotate(angle)
            }
            if (!isExifMirrored(orientation)) {
              postScale(-1f, 1f)
            }
          }

          transformedBitmap = Bitmap.createBitmap(
            decoded,
            0,
            0,
            decoded.width,
            decoded.height,
            matrix,
            true
          )
          val outputBitmap = transformedBitmap ?: decoded

          FileOutputStream(destFile).use { stream ->
            outputBitmap.compress(Bitmap.CompressFormat.JPEG, 98, stream)
          }

          val destExif = ExifInterface(destFile.absolutePath)
          copyExifMetadata(exif, destExif)
          destExif.setAttribute(
            ExifInterface.TAG_ORIENTATION,
            ExifInterface.ORIENTATION_NORMAL.toString()
          )
          destExif.saveAttributes()

          promise.resolve(Uri.fromFile(destFile).toString())
        } catch (e: Throwable) {
          promise.reject("ERR_FLIP_FAILED", e.message ?: "Failed to mirror JPEG.", e)
        } finally {
          transformedBitmap?.let { bmp ->
            if (bmp != sourceBitmap && !bmp.isRecycled) {
              bmp.recycle()
            }
          }
          sourceBitmap?.let { bmp ->
            if (!bmp.isRecycled) {
              bmp.recycle()
            }
          }
        }
      }
    }
  }

  private fun findPreviewView(root: View?): PreviewView? {
    if (root == null) return null
    if (root is PreviewView) return root
    if (root is ViewGroup) {
      for (i in 0 until root.childCount) {
        val match = findPreviewView(root.getChildAt(i))
        if (match != null) return match
      }
    }
    return null
  }

  private fun resolveLocalFile(uriOrPath: String): File {
    val parsed = Uri.parse(uriOrPath)
    val path = parsed.path
    return if (parsed.scheme == "file" && !path.isNullOrEmpty()) {
      File(path)
    } else {
      File(uriOrPath)
    }
  }

  private fun exifRotationDegrees(orientation: Int): Float = when (orientation) {
    ExifInterface.ORIENTATION_ROTATE_90,
    ExifInterface.ORIENTATION_TRANSPOSE -> 90f
    ExifInterface.ORIENTATION_ROTATE_180,
    ExifInterface.ORIENTATION_FLIP_VERTICAL -> 180f
    ExifInterface.ORIENTATION_ROTATE_270,
    ExifInterface.ORIENTATION_TRANSVERSE -> 270f
    else -> 0f
  }

  private fun isExifMirrored(orientation: Int): Boolean = when (orientation) {
    ExifInterface.ORIENTATION_FLIP_HORIZONTAL,
    ExifInterface.ORIENTATION_FLIP_VERTICAL,
    ExifInterface.ORIENTATION_TRANSPOSE,
    ExifInterface.ORIENTATION_TRANSVERSE -> true
    else -> false
  }

  private fun copyExifMetadata(src: ExifInterface, dst: ExifInterface) {
    val tags = arrayOf(
      ExifInterface.TAG_DATETIME,
      ExifInterface.TAG_DATETIME_ORIGINAL,
      ExifInterface.TAG_DATETIME_DIGITIZED,
      ExifInterface.TAG_MAKE,
      ExifInterface.TAG_MODEL,
      ExifInterface.TAG_EXPOSURE_TIME,
      ExifInterface.TAG_F_NUMBER,
      ExifInterface.TAG_FOCAL_LENGTH,
      ExifInterface.TAG_ISO_SPEED_RATINGS,
      ExifInterface.TAG_FLASH,
      ExifInterface.TAG_WHITE_BALANCE
    )
    for (tag in tags) {
      val value = src.getAttribute(tag)
      if (value != null) {
        dst.setAttribute(tag, value)
      }
    }
  }
}
