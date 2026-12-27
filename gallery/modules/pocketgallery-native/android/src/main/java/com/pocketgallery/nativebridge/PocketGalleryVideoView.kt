package com.pocketgallery.nativebridge

import android.content.Context
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.view.GestureDetector
import android.view.MotionEvent
import android.view.ViewGroup
import androidx.annotation.OptIn
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.PlayerView
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import org.json.JSONObject

/**
 * Native Android Media3 (ExoPlayer) video playback view supporting local content:// URIs
 * and remote HTTPS PocketNode streams with optional request headers.
 */
@OptIn(UnstableApi::class)
class PocketGalleryVideoView(
  context: Context,
  appContext: AppContext
) : ExpoView(context, appContext) {

  override val shouldUseAndroidLayout: Boolean = true

  val onStatus by EventDispatcher<Map<String, Any?>>()
  val onTap by EventDispatcher<Map<String, Any>>()

  private val httpFactory = DefaultHttpDataSource.Factory()
    .setAllowCrossProtocolRedirects(true)

  private val player: ExoPlayer = ExoPlayer.Builder(context)
    .setMediaSourceFactory(
      DefaultMediaSourceFactory(DefaultDataSource.Factory(context, httpFactory))
    )
    .build()

  private val playerView: PlayerView = PlayerView(context).apply {
    layoutParams = LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
    useController = false
    player = this@PocketGalleryVideoView.player
  }

  private val handler = Handler(Looper.getMainLooper())
  private var currentUri: String? = null
  private var desiredPaused = false

  private val tapDetector = GestureDetector(
    context,
    object : GestureDetector.SimpleOnGestureListener() {
      override fun onSingleTapConfirmed(e: MotionEvent): Boolean {
        onTap(mapOf("x" to e.x, "y" to e.y))
        return true
      }
    }
  )

  private val progressTicker = object : Runnable {
    override fun run() {
      emitStatus()
      if (player.isPlaying) {
        handler.postDelayed(this, 250L)
      }
    }
  }

  init {
    addView(playerView)
    player.addListener(object : Player.Listener {
      override fun onIsPlayingChanged(isPlaying: Boolean) {
        emitStatus()
        handler.removeCallbacks(progressTicker)
        if (isPlaying) {
          handler.post(progressTicker)
        }
      }

      override fun onPlaybackStateChanged(playbackState: Int) {
        emitStatus()
      }

      override fun onPlayerError(error: PlaybackException) {
        onStatus(
          mapOf(
            "isPlaying" to false,
            "positionMs" to player.currentPosition.coerceAtLeast(0L),
            "durationMs" to player.duration.coerceAtLeast(0L),
            "isBuffering" to false,
            "error" to (error.message ?: "Video playback failed")
          )
        )
      }
    })
  }

  fun setUri(uri: String?) {
    if (uri == currentUri) return
    currentUri = uri
    if (uri.isNullOrBlank()) {
      player.stop()
      player.clearMediaItems()
      return
    }
    player.setMediaItem(MediaItem.fromUri(Uri.parse(uri)))
    player.prepare()
    player.playWhenReady = !desiredPaused
  }

  fun setPaused(paused: Boolean) {
    desiredPaused = paused
    player.playWhenReady = !paused
    if (paused) {
      player.pause()
    } else if (player.playbackState == Player.STATE_ENDED) {
      player.seekTo(0L)
      player.play()
    } else {
      player.play()
    }
  }

  fun setSeekToMs(positionMs: Double?) {
    if (positionMs == null || positionMs < 0) return
    player.seekTo(positionMs.toLong())
    emitStatus()
  }

  fun setHeadersJson(headersJson: String?) {
    if (headersJson.isNullOrBlank()) return
    try {
      val json = JSONObject(headersJson)
      val headers = mutableMapOf<String, String>()
      val keys = json.keys()
      while (keys.hasNext()) {
        val k = keys.next()
        headers[k] = json.optString(k, "")
      }
      httpFactory.setDefaultRequestProperties(headers)
    } catch (_: Exception) {
      // Ignore malformed headers JSON.
    }
  }

  override fun onTouchEvent(event: MotionEvent): Boolean {
    tapDetector.onTouchEvent(event)
    return true
  }

  override fun onDetachedFromWindow() {
    super.onDetachedFromWindow()
    handler.removeCallbacks(progressTicker)
    player.release()
  }

  private fun emitStatus() {
    val duration = player.duration.let { if (it < 0) 0L else it }
    onStatus(
      mapOf(
        "isPlaying" to player.isPlaying,
        "positionMs" to player.currentPosition.coerceAtLeast(0L),
        "durationMs" to duration,
        "isBuffering" to (player.playbackState == Player.STATE_BUFFERING),
        "error" to null
      )
    )
  }
}
