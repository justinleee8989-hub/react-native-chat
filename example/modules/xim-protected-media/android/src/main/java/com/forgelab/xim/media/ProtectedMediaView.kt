package com.forgelab.xim.media

import android.content.Context
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.ProgressiveMediaSource
import androidx.media3.ui.PlayerView
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.views.ExpoView
import expo.modules.kotlin.viewevent.EventDispatcher

@androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)
class ProtectedMediaView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  override val shouldUseAndroidLayout = true
  private val playerView = PlayerView(context)
  private var player: ExoPlayer? = null
  private var mailbox: RangeMailbox? = null
  private var lease: String? = null
  val onRead by EventDispatcher<Map<String, Any>>()
  val onCancel by EventDispatcher<Map<String, Any>>()
  val onFailure by EventDispatcher<Map<String, Any>>()
  val onStatus by EventDispatcher<Map<String, Any>>()
  val onClose by EventDispatcher<Map<String, Any>>()
  private val ticker = Handler(Looper.getMainLooper())
  private val tick = object : Runnable {
    override fun run() {
      report()
      if (player?.isPlaying == true) ticker.postDelayed(this, 250)
    }
  }
  init {
    playerView.useController = true
    addView(playerView, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
  }
  fun configure(source: ProtectedMediaSource?) {
    close()
    if (source == null) return
    if (!source.lease.matches(Regex("^[a-f0-9]{32}$")) || !source.size.isFinite() || source.size % 1 != 0.0 || source.size <= 0 || source.size > 9007199254740991.0
      || !(source.mime.startsWith("audio/") || source.mime.startsWith("video/"))) {
      onFailure(emptyMap()); return
    }
    val token = source.lease
    lease = token
    val reader = RangeMailbox(emit = { id, start, length ->
      if (lease == token) onRead(mapOf("lease" to token, "request" to id, "start" to start.toDouble(), "length" to length))
    }, cancelled = { id -> onCancel(mapOf("lease" to token, "request" to id)) })
    mailbox = reader
    val uri = Uri.parse("xim-e2ee://$token")
    val factory = androidx.media3.datasource.DataSource.Factory { AuthenticatedRangeSource(uri, source.size.toLong(), reader) }
    val item = MediaItem.Builder().setUri(uri).setMimeType(source.mime).build()
    // A voice note is a few MB at most: read whole at once, while its download address is fresh. With
    // a video's small buffer its last part was asked for only a second before the end, after a
    // minute idle, and one failed read there ended a long note with 文件暂时无法打开.
    val audio = source.mime.startsWith("audio/")
    val media = ProgressiveMediaSource.Factory(factory)
      .apply { if (audio) setContinueLoadingCheckIntervalBytes(64 * 1024) }
      .createMediaSource(item)
    val control = if (audio)
      DefaultLoadControl.Builder().setBufferDurationsMs(2000, 15 * 60 * 1000, 250, 500).setTargetBufferBytes(16 * 1024 * 1024).build()
    else
      DefaultLoadControl.Builder().setBufferDurationsMs(1000, 3000, 250, 500).setTargetBufferBytes(4 * 1024 * 1024).build()
    val instance = ExoPlayer.Builder(context).setLoadControl(control).build()
    player = instance
    instance.addListener(object : Player.Listener {
      override fun onPlayerError(error: PlaybackException) {
        if (lease == token) { close(); onFailure(emptyMap()) }
      }
      override fun onIsPlayingChanged(isPlaying: Boolean) {
        if (lease != token) return
        ticker.removeCallbacks(tick)
        tick.run()
      }
      override fun onPlaybackStateChanged(state: Int) {
        if (lease != token) return
        // Back to the start once it has played through, ready to play again.
        if (state == Player.STATE_ENDED) { instance.pause(); instance.seekTo(0) }
        report()
      }
    })
    playerView.player = instance
    instance.playWhenReady = source.autoPlay
    instance.setMediaSource(media)
    instance.prepare()
  }
  fun respond(token: String, request: String, bytes: String?) {
    if (lease == token) mailbox?.respond(request, bytes)
  }
  fun setControls(shown: Boolean) { playerView.useController = shown }
  fun play() { if (lease != null) player?.play() }
  fun pause() { player?.pause() }
  private fun report() {
    val current = player ?: return
    if (lease == null) return
    val length = current.duration
    onStatus(mapOf(
      "playing" to current.isPlaying,
      "position" to current.currentPosition.coerceAtLeast(0) / 1000.0,
      "duration" to (if (length > 0) length / 1000.0 else 0.0),
    ))
  }
  /** Closed by the view itself (off screen, hidden), which its owner must hear of: the source it
   * gave is spent, and the same one would not play again. */
  private fun closeByItself() {
    if (lease == null) return
    close()
    onClose(emptyMap())
  }
  fun close() {
    lease = null
    ticker.removeCallbacks(tick)
    mailbox?.close(); mailbox = null
    playerView.player = null
    player?.release(); player = null
  }
  override fun onDetachedFromWindow() { closeByItself(); super.onDetachedFromWindow() }
  override fun onWindowVisibilityChanged(visibility: Int) {
    super.onWindowVisibilityChanged(visibility)
    if (visibility != View.VISIBLE) closeByItself()
  }
}
