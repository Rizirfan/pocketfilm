package com.pocketgallery.nativebridge

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.SurfaceTexture
import android.hardware.Camera
import android.view.TextureView
import android.view.ViewGroup
import androidx.core.content.ContextCompat
import com.google.zxing.BarcodeFormat
import com.google.zxing.BinaryBitmap
import com.google.zxing.DecodeHintType
import com.google.zxing.MultiFormatReader
import com.google.zxing.PlanarYUVLuminanceSource
import com.google.zxing.common.HybridBinarizer
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Lightweight QR code scanner view using pure-Java ZXing (~540 KB) + Android Camera preview,
 * avoiding multi-MB MLKit native libraries while supporting all Android devices.
 */
@Suppress("DEPRECATION")
class PocketGalleryQrScannerView(
  context: Context,
  appContext: AppContext
) : ExpoView(context, appContext), TextureView.SurfaceTextureListener {

  override val shouldUseAndroidLayout: Boolean = true

  val onQrScanned by EventDispatcher<Map<String, Any>>()

  private val textureView = TextureView(context).apply {
    layoutParams = LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
    surfaceTextureListener = this@PocketGalleryQrScannerView
  }

  private val reader = MultiFormatReader().apply {
    setHints(mapOf(DecodeHintType.POSSIBLE_FORMATS to listOf(BarcodeFormat.QR_CODE)))
  }

  private var camera: Camera? = null
  private var isActive = true
  private val scanningPaused = AtomicBoolean(false)
  private var lastFrameMs = 0L
  private var lastScannedText: String? = null
  private var lastScannedAtMs = 0L

  init {
    addView(textureView)
  }

  fun setActive(active: Boolean) {
    isActive = active
    scanningPaused.set(!active)
    if (!active) {
      stopCamera()
    } else if (textureView.isAvailable && camera == null) {
      textureView.surfaceTexture?.let { startCamera(it) }
    }
  }

  override fun onSurfaceTextureAvailable(surface: SurfaceTexture, width: Int, height: Int) {
    if (isActive) {
      startCamera(surface)
    }
  }

  override fun onSurfaceTextureSizeChanged(surface: SurfaceTexture, width: Int, height: Int) = Unit

  override fun onSurfaceTextureDestroyed(surface: SurfaceTexture): Boolean {
    stopCamera()
    return true
  }

  override fun onSurfaceTextureUpdated(surface: SurfaceTexture) = Unit

  override fun onDetachedFromWindow() {
    super.onDetachedFromWindow()
    stopCamera()
  }

  private fun startCamera(surface: SurfaceTexture) {
    if (ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
      return
    }
    try {
      val cam = Camera.open(Camera.CameraInfo.CAMERA_FACING_BACK)
      camera = cam
      val params = cam.parameters
      if (params.supportedFocusModes?.contains(Camera.Parameters.FOCUS_MODE_CONTINUOUS_PICTURE) == true) {
        params.focusMode = Camera.Parameters.FOCUS_MODE_CONTINUOUS_PICTURE
      }
      cam.parameters = params
      cam.setDisplayOrientation(90)
      cam.setPreviewTexture(surface)
      cam.setPreviewCallback { data, c ->
        if (scanningPaused.get() || data == null) return@setPreviewCallback
        val now = System.currentTimeMillis()
        if (now - lastFrameMs < 220L) return@setPreviewCallback
        lastFrameMs = now
        val size = try {
          c.parameters.previewSize
        } catch (_: Exception) {
          null
        } ?: return@setPreviewCallback

        val source = PlanarYUVLuminanceSource(
          data,
          size.width,
          size.height,
          0,
          0,
          size.width,
          size.height,
          false
        )
        val bitmap = BinaryBitmap(HybridBinarizer(source))
        try {
          val result = reader.decodeWithState(bitmap)
          if (result != null) {
            val text = result.text
            val nowMs = System.currentTimeMillis()
            val isDuplicate =
              text == lastScannedText && nowMs - lastScannedAtMs < 10_000L
            if (!isDuplicate && scanningPaused.compareAndSet(false, true)) {
              lastScannedText = text
              lastScannedAtMs = nowMs
              onQrScanned(mapOf("value" to text))
              // Resume scanning shortly afterwards so a fresh QR can be
              // scanned if this one was invalid or expired.
              textureView.postDelayed({ scanningPaused.set(false) }, 3_000L)
            }
          }
        } catch (_: Exception) {
          // No QR code found in this frame.
        } finally {
          reader.reset()
        }
      }
      cam.startPreview()
    } catch (_: Exception) {
      stopCamera()
    }
  }

  private fun stopCamera() {
    try {
      camera?.setPreviewCallback(null)
      camera?.stopPreview()
      camera?.release()
    } catch (_: Exception) {
      // Ignore cleanup errors.
    } finally {
      camera = null
    }
  }
}
