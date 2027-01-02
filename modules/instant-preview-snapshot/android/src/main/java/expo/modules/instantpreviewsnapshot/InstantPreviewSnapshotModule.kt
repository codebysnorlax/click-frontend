package expo.modules.instantpreviewsnapshot

import android.app.Activity
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.net.Uri
import android.os.Bundle
import android.provider.Settings
import android.view.View
import android.view.ViewGroup
import android.view.ViewParent
import androidx.camera.core.Camera
import androidx.camera.core.CameraControl
import androidx.camera.core.FocusMeteringAction
import androidx.camera.view.PreviewView
import androidx.core.content.ContextCompat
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
import java.lang.ref.WeakReference
import java.security.MessageDigest
import java.util.Locale
import java.util.UUID
import java.util.concurrent.ExecutionException
import java.util.concurrent.TimeUnit

class InstantPreviewSnapshotModule : Module() {
  private val moduleScope = CoroutineScope(Dispatchers.IO + SupervisorJob())
  @Volatile private var lastExposureCameraRef: WeakReference<Camera>? = null
  @Volatile private var lastExposureTargetIdx: Int? = null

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
          val previewStartMs = System.currentTimeMillis()

          moduleScope.launch {
            var scaledBitmap: Bitmap? = null
            try {
              val maxDim = 1440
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
                targetBitmap.compress(Bitmap.CompressFormat.JPEG, 90, stream)
              }
              val previewMs = System.currentTimeMillis() - previewStartMs
              android.util.Log.i(
                "InstantPreviewSnapshot",
                "[ClickCapture] previewGrab: raw=${rawWidth}x${rawHeight}, " +
                  "preview=${targetBitmap.width}x${targetBitmap.height}, " +
                  "bytes=${outFile.length()}, durationMs=$previewMs"
              )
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
      val flipStartMs = System.currentTimeMillis()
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
          val beforeBytes = sourceFile.length()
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
            outputBitmap.compress(Bitmap.CompressFormat.JPEG, 92, stream)
          }

          val destExif = ExifInterface(destFile.absolutePath)
          copyExifMetadata(exif, destExif)
          destExif.setAttribute(
            ExifInterface.TAG_ORIENTATION,
            ExifInterface.ORIENTATION_NORMAL.toString()
          )
          destExif.saveAttributes()

          val flipMs = System.currentTimeMillis() - flipStartMs
          android.util.Log.i(
            "InstantPreviewSnapshot",
            "[ClickCapture] flipJpegHorizontal: quality=92, " +
              "beforeBytes=$beforeBytes, afterBytes=${destFile.length()}, " +
              "resolution=${outputBitmap.width}x${outputBitmap.height}, durationMs=$flipMs"
          )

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

    AsyncFunction("focusAtPointAsync") { viewTag: Int?, normX: Double, normY: Double, lockFocus: Boolean, promise: Promise ->
      val activity = appContext.currentActivity
      if (activity == null || activity.isFinishing || activity.isDestroyed) {
        promise.resolve(false)
        return@AsyncFunction
      }
      val context = appContext.reactContext ?: activity

      activity.runOnUiThread {
        try {
          if (activity.isFinishing || activity.isDestroyed) {
            promise.resolve(false)
            return@runOnUiThread
          }

          val resolved = resolvePreviewAndCamera(viewTag, activity)
          val previewView = resolved?.first
          val camera = resolved?.second

          if (previewView == null || camera == null || previewView.width <= 0 || previewView.height <= 0) {
            promise.resolve(false)
            return@runOnUiThread
          }

          val clampedX = normX.toFloat().coerceIn(0f, 1f)
          val clampedY = normY.toFloat().coerceIn(0f, 1f)
          val point = previewView.meteringPointFactory.createPoint(
            clampedX * previewView.width.toFloat(),
            clampedY * previewView.height.toFloat()
          )
          val afAeBuilder = FocusMeteringAction.Builder(
            point,
            FocusMeteringAction.FLAG_AF or FocusMeteringAction.FLAG_AE
          )
          if (lockFocus) {
            afAeBuilder.disableAutoCancel()
          } else {
            afAeBuilder.setAutoCancelDuration(4, TimeUnit.SECONDS)
          }
          val afAeAction = afAeBuilder.build()

          val action = if (camera.cameraInfo.isFocusMeteringSupported(afAeAction)) {
            afAeAction
          } else {
            val aeBuilder = FocusMeteringAction.Builder(point, FocusMeteringAction.FLAG_AE)
            if (lockFocus) {
              aeBuilder.disableAutoCancel()
            } else {
              aeBuilder.setAutoCancelDuration(4, TimeUnit.SECONDS)
            }
            val aeAction = aeBuilder.build()
            if (!camera.cameraInfo.isFocusMeteringSupported(aeAction)) {
              promise.resolve(false)
              return@runOnUiThread
            }
            aeAction
          }

          val future = camera.cameraControl.startFocusAndMetering(action)
          future.addListener(
            {
              try {
                val result = future.get()
                promise.resolve(result?.isFocusSuccessful == true)
              } catch (_: Throwable) {
                promise.resolve(false)
              }
            },
            ContextCompat.getMainExecutor(context)
          )
        } catch (_: Throwable) {
          promise.resolve(false)
        }
      }
    }

    AsyncFunction("setExposureCompensationAsync") { viewTag: Int?, normalizedBias: Double, promise: Promise ->
      val activity = appContext.currentActivity
      if (activity == null || activity.isFinishing || activity.isDestroyed) {
        promise.resolve(false)
        return@AsyncFunction
      }
      val context = appContext.reactContext ?: activity

      activity.runOnUiThread {
        try {
          if (activity.isFinishing || activity.isDestroyed) {
            promise.resolve(false)
            return@runOnUiThread
          }

          val camera = resolvePreviewAndCamera(viewTag, activity)?.second
          if (camera == null) {
            promise.resolve(false)
            return@runOnUiThread
          }

          val exposureState = camera.cameraInfo.exposureState
          if (!exposureState.isExposureCompensationSupported) {
            promise.resolve(false)
            return@runOnUiThread
          }

          val range = exposureState.exposureCompensationRange
          val minIdx = range.lower
          val maxIdx = range.upper
          if (minIdx >= maxIdx) {
            promise.resolve(false)
            return@runOnUiThread
          }

          val clamped = normalizedBias.coerceIn(-1.0, 1.0)
          val targetIdx = if (clamped >= 0.0) {
            Math.round(clamped * maxIdx).toInt()
          } else {
            Math.round(-clamped * minIdx).toInt()
          }.coerceIn(minIdx, maxIdx)

          if (
            lastExposureCameraRef?.get() === camera &&
            lastExposureTargetIdx == targetIdx &&
            exposureState.exposureCompensationIndex == targetIdx
          ) {
            promise.resolve(true)
            return@runOnUiThread
          }

          lastExposureCameraRef = WeakReference(camera)
          lastExposureTargetIdx = targetIdx

          val future = camera.cameraControl.setExposureCompensationIndex(targetIdx)
          future.addListener(
            {
              try {
                future.get()
                promise.resolve(true)
              } catch (e: Throwable) {
                val cause = (e as? ExecutionException)?.cause ?: e
                if (cause is CameraControl.OperationCanceledException) {
                  promise.resolve(true)
                } else {
                  promise.resolve(false)
                }
              }
            },
            ContextCompat.getMainExecutor(context)
          )
        } catch (_: Throwable) {
          promise.resolve(false)
        }
      }
    }

    AsyncFunction("cancelFocusAsync") { viewTag: Int?, promise: Promise ->
      val activity = appContext.currentActivity
      if (activity == null || activity.isFinishing || activity.isDestroyed) {
        promise.resolve(false)
        return@AsyncFunction
      }

      activity.runOnUiThread {
        try {
          val camera = resolvePreviewAndCamera(viewTag, activity)?.second
          if (camera == null) {
            promise.resolve(false)
            return@runOnUiThread
          }
          camera.cameraControl.cancelFocusAndMetering()
          promise.resolve(true)
        } catch (_: Throwable) {
          promise.resolve(false)
        }
      }
    }
  }

  private fun resolvePreviewAndCamera(viewTag: Int?, activity: Activity): Pair<PreviewView, Camera>? {
    val taggedView = viewTag?.let { tag ->
      runCatching { appContext.findView<View>(tag) }.getOrNull()
    }
    findPreviewWithCamera(taggedView)?.let { return it }
    return findPreviewWithCamera(activity.window?.decorView)
  }

  private fun findPreviewWithCamera(root: View?): Pair<PreviewView, Camera>? {
    if (root == null) return null
    var unattachedMatch: Pair<PreviewView, Camera>? = null

    fun visit(view: View): Pair<PreviewView, Camera>? {
      if (view is PreviewView) {
        val cam = findCameraForPreview(view)
        if (cam != null) {
          if (view.isAttachedToWindow) {
            return view to cam
          }
          if (unattachedMatch == null) {
            unattachedMatch = view to cam
          }
        }
      }
      if (view is ViewGroup) {
        for (i in 0 until view.childCount) {
          visit(view.getChildAt(i))?.let { return it }
        }
      }
      return null
    }

    return visit(root) ?: unattachedMatch
  }

  private fun findPreviewView(root: View?): PreviewView? {
    if (root == null) return null
    findPreviewWithCamera(root)?.let { return it.first }

    var attachedFallback: PreviewView? = null
    var anyFallback: PreviewView? = null
    fun visit(view: View) {
      if (view is PreviewView) {
        if (view.isAttachedToWindow && attachedFallback == null) {
          attachedFallback = view
        }
        if (anyFallback == null) {
          anyFallback = view
        }
      }
      if (view is ViewGroup) {
        for (i in 0 until view.childCount) {
          visit(view.getChildAt(i))
        }
      }
    }
    visit(root)
    return attachedFallback ?: anyFallback
  }

  private fun findCameraForPreview(previewView: PreviewView): Camera? {
    var current: ViewParent? = previewView.parent
    while (current != null) {
      val directGetter = runCatching {
        current.javaClass.getMethod("getCamera").invoke(current) as? Camera
      }.getOrNull()
      if (directGetter != null) {
        return directGetter
      }

      // Scan all declared fields across superclasses so R8/ProGuard field renaming cannot break lookup.
      var cls: Class<*>? = current.javaClass
      while (cls != null && cls != Any::class.java) {
        for (field in cls.declaredFields) {
          val value = runCatching {
            field.isAccessible = true
            field.get(current)
          }.getOrNull()
          if (value is Camera) {
            return value
          }
        }
        cls = cls.superclass
      }
      current = current.parent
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
