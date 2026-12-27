package com.pocketgallery.nativebridge

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.graphics.PointF
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.view.GestureDetector
import android.view.MotionEvent
import android.view.ScaleGestureDetector
import android.view.ViewGroup
import android.widget.ImageView
import androidx.exifinterface.media.ExifInterface
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import java.util.concurrent.Executors
import kotlin.math.max
import kotlin.math.min

/**
 * Hardware-friendly native ImageView supporting pinch-to-zoom, double-tap zoom, pan,
 * EXIF orientation correction, and staged original-resolution loading when zoomed in.
 */
class PocketGalleryZoomImageView(
  context: Context,
  appContext: AppContext
) : ExpoView(context, appContext) {

  override val shouldUseAndroidLayout: Boolean = true

  val onSingleTap by EventDispatcher<Map<String, Any>>()
  val onZoomChange by EventDispatcher<Map<String, Any>>()

  private val imageView = ImageView(context).apply {
    layoutParams = LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
    scaleType = ImageView.ScaleType.MATRIX
  }

  private val matrix = Matrix()
  private val matrixValues = FloatArray(9)
  private val mainHandler = Handler(Looper.getMainLooper())
  private val executor = Executors.newSingleThreadExecutor()

  private var currentUri: String? = null
  private var loadedMaxDim: Int = 0
  private var highResRequested = false
  private var baseScale = 1f
  private var currentScale = 1f
  private var bitmapWidth = 0
  private var bitmapHeight = 0
  private var lastPan = PointF()
  private var isPanning = false

  private val scaleDetector = ScaleGestureDetector(
    context,
    object : ScaleGestureDetector.SimpleOnScaleGestureListener() {
      override fun onScale(detector: ScaleGestureDetector): Boolean {
        val prevScale = currentScale
        val targetScale = (prevScale * detector.scaleFactor).coerceIn(1f, 5f)
        val factor = targetScale / prevScale
        if (factor != 1f) {
          matrix.postScale(factor, factor, detector.focusX, detector.focusY)
          currentScale = targetScale
          constrainMatrix()
          imageView.imageMatrix = matrix
          notifyZoomAndUpgradeIfNeeded()
        }
        return true
      }
    }
  )

  private val gestureDetector = GestureDetector(
    context,
    object : GestureDetector.SimpleOnGestureListener() {
      override fun onSingleTapConfirmed(e: MotionEvent): Boolean {
        onSingleTap(mapOf("x" to e.x, "y" to e.y))
        return true
      }

      override fun onDoubleTap(e: MotionEvent): Boolean {
        if (currentScale > 1.25f) {
          resetToFit()
        } else {
          val target = 2.5f
          val factor = target / currentScale
          matrix.postScale(factor, factor, e.x, e.y)
          currentScale = target
          constrainMatrix()
          imageView.imageMatrix = matrix
          notifyZoomAndUpgradeIfNeeded()
        }
        return true
      }
    }
  )

  init {
    addView(imageView)
  }

  fun setUri(uri: String?) {
    if (uri == currentUri) return
    currentUri = uri
    loadedMaxDim = 0
    currentScale = 1f
    imageView.setImageBitmap(null)
    if (!uri.isNullOrBlank()) {
      loadBitmap(uri, maxDimension = if (highResRequested) 4096 else 1600)
    }
  }

  fun setHighRes(enabled: Boolean) {
    highResRequested = enabled
    val uri = currentUri ?: return
    if (enabled && loadedMaxDim < 4096) {
      loadBitmap(uri, maxDimension = 4096)
    }
  }

  override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
    super.onLayout(changed, l, t, r, b)
    if (changed && bitmapWidth > 0 && bitmapHeight > 0 && currentScale <= 1.01f) {
      resetToFit()
    }
  }

  override fun onTouchEvent(event: MotionEvent): Boolean {
    val pointerCount = event.pointerCount
    scaleDetector.onTouchEvent(event)
    gestureDetector.onTouchEvent(event)

    when (event.actionMasked) {
      MotionEvent.ACTION_DOWN -> {
        lastPan.set(event.x, event.y)
        isPanning = false
      }
      MotionEvent.ACTION_MOVE -> {
        if (!scaleDetector.isInProgress && currentScale > 1.02f && pointerCount == 1) {
          val dx = event.x - lastPan.x
          val dy = event.y - lastPan.y
          if (isPanning || dx * dx + dy * dy > 16f) {
            isPanning = true
            matrix.postTranslate(dx, dy)
            constrainMatrix()
            imageView.imageMatrix = matrix
          }
          lastPan.set(event.x, event.y)
        }
      }
      MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
        isPanning = false
      }
    }

    // Disallow parent horizontal pager interception while zoomed in or pinching.
    parent?.requestDisallowInterceptTouchEvent(currentScale > 1.02f || pointerCount > 1)
    return true
  }

  override fun onDetachedFromWindow() {
    super.onDetachedFromWindow()
    executor.shutdownNow()
  }

  private fun loadBitmap(uriString: String, maxDimension: Int) {
    executor.execute {
      try {
        val decoded = decodeSampledBitmap(Uri.parse(uriString), maxDimension) ?: return@execute
        mainHandler.post {
          if (uriString != currentUri) {
            decoded.recycle()
            return@post
          }
          val previousScale = currentScale
          bitmapWidth = decoded.width
          bitmapHeight = decoded.height
          loadedMaxDim = maxDimension
          imageView.setImageBitmap(decoded)
          if (previousScale <= 1.01f) {
            resetToFit()
          } else {
            recomputeBaseScalePreservingZoom(previousScale)
          }
        }
      } catch (_: Exception) {
        // Gracefully ignore unreadable/corrupted image URIs.
      }
    }
  }

  private fun decodeSampledBitmap(uri: Uri, maxDimension: Int): Bitmap? {
    val resolver = context.contentResolver
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    resolver.openInputStream(uri)?.use { stream ->
      BitmapFactory.decodeStream(stream, null, bounds)
    }
    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null

    var sampleSize = 1
    while (bounds.outWidth / sampleSize > maxDimension || bounds.outHeight / sampleSize > maxDimension) {
      sampleSize *= 2
    }

    val decodeOpts = BitmapFactory.Options().apply {
      inSampleSize = sampleSize
      inPreferredConfig = Bitmap.Config.ARGB_8888
    }
    val rawBitmap = resolver.openInputStream(uri)?.use { stream ->
      BitmapFactory.decodeStream(stream, null, decodeOpts)
    } ?: return null

    val orientation = try {
      resolver.openInputStream(uri)?.use { stream ->
        ExifInterface(stream).getAttributeInt(
          ExifInterface.TAG_ORIENTATION,
          ExifInterface.ORIENTATION_NORMAL
        )
      } ?: ExifInterface.ORIENTATION_NORMAL
    } catch (_: Exception) {
      ExifInterface.ORIENTATION_NORMAL
    }

    val rotationDegrees = when (orientation) {
      ExifInterface.ORIENTATION_ROTATE_90 -> 90f
      ExifInterface.ORIENTATION_ROTATE_180 -> 180f
      ExifInterface.ORIENTATION_ROTATE_270 -> 270f
      else -> 0f
    }
    if (rotationDegrees == 0f) return rawBitmap

    val rotMatrix = Matrix().apply { postRotate(rotationDegrees) }
    val rotated = Bitmap.createBitmap(rawBitmap, 0, 0, rawBitmap.width, rawBitmap.height, rotMatrix, true)
    if (rotated !== rawBitmap) {
      rawBitmap.recycle()
    }
    return rotated
  }

  private fun resetToFit() {
    val vw = width.toFloat()
    val vh = height.toFloat()
    if (vw <= 0f || vh <= 0f || bitmapWidth <= 0 || bitmapHeight <= 0) return

    baseScale = min(vw / bitmapWidth.toFloat(), vh / bitmapHeight.toFloat())
    currentScale = 1f
    val dx = (vw - bitmapWidth * baseScale) / 2f
    val dy = (vh - bitmapHeight * baseScale) / 2f
    matrix.reset()
    matrix.postScale(baseScale, baseScale)
    matrix.postTranslate(dx, dy)
    imageView.imageMatrix = matrix
    onZoomChange(mapOf("scale" to 1.0))
  }

  private fun recomputeBaseScalePreservingZoom(targetScale: Float) {
    val vw = width.toFloat()
    val vh = height.toFloat()
    if (vw <= 0f || vh <= 0f || bitmapWidth <= 0 || bitmapHeight <= 0) return
    baseScale = min(vw / bitmapWidth.toFloat(), vh / bitmapHeight.toFloat())
    val totalScale = baseScale * targetScale
    val dx = (vw - bitmapWidth * totalScale) / 2f
    val dy = (vh - bitmapHeight * totalScale) / 2f
    matrix.reset()
    matrix.postScale(totalScale, totalScale)
    matrix.postTranslate(dx, dy)
    constrainMatrix()
    imageView.imageMatrix = matrix
  }

  private fun constrainMatrix() {
    val vw = width.toFloat()
    val vh = height.toFloat()
    if (vw <= 0f || vh <= 0f || bitmapWidth <= 0 || bitmapHeight <= 0) return

    matrix.getValues(matrixValues)
    val scale = matrixValues[Matrix.MSCALE_X]
    val contentW = bitmapWidth * scale
    val contentH = bitmapHeight * scale
    var tx = matrixValues[Matrix.MTRANS_X]
    var ty = matrixValues[Matrix.MTRANS_Y]

    tx = if (contentW <= vw) {
      (vw - contentW) / 2f
    } else {
      tx.coerceIn(vw - contentW, 0f)
    }

    ty = if (contentH <= vh) {
      (vh - contentH) / 2f
    } else {
      ty.coerceIn(vh - contentH, 0f)
    }

    matrixValues[Matrix.MTRANS_X] = tx
    matrixValues[Matrix.MTRANS_Y] = ty
    matrix.setValues(matrixValues)
  }

  private fun notifyZoomAndUpgradeIfNeeded() {
    onZoomChange(mapOf("scale" to currentScale.toDouble()))
    if (currentScale > 1.4f && loadedMaxDim < 4096) {
      currentUri?.let { loadBitmap(it, maxDimension = 4096) }
    }
  }
}
