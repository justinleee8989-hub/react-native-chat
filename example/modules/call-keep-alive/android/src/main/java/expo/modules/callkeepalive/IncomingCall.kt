package expo.modules.callkeepalive

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.MediaPlayer
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import androidx.core.app.NotificationChannelCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.Person

/**
 * A one-to-one call ringing while the app is in the background, but still running
 * (docs/openim/IOS_CALLKIT_DESIGN_2026-12-23.md, 问题 A): the system's incoming-call notification,
 * with 接听 and 拒接, shown full screen where the system allows it. The ringtone plays here, over
 * and over, until the call stops ringing here or the user acts on it: the app's own player is
 * paused in the background, and the notification is silent, because a channel's sound is the
 * user's to turn off and some systems (MIUI) turn it off for every app by default. As a phone
 * rings, it follows the ringer: silent mode rings not at all, vibrate mode only vibrates.
 *
 * What the user does waits in `actions` until the JavaScript takes it (`take`): 接听 opens the app,
 * which may come up before the JavaScript listens. The ringtone is res/raw/xim_call_ring.wav, a
 * copy of assets/sounds/ringtone.wav (what the app rings with in front): change both together.
 */
object IncomingCall {
  const val NOTIFICATION_ID = 7002
  // A channel's sound is fixed once made: this one is silent (the ringtone plays here), under an ID
  // of its own, as test phones still have an "incoming_call" channel that had a sound.
  private const val CHANNEL_ID = "incoming_call_silent"
  /** A call rings for at most a minute (the server's lease): never longer here. */
  private const val RING_MS = 60_000L
  const val EXTRA_ROOM = "xim_call_room"
  const val EXTRA_ANSWER = "xim_call_answer"
  private const val ACTION_DECLINE = "expo.modules.callkeepalive.DECLINE"

  /** Told when an action waits: the module then tells the JavaScript to take it. */
  @Volatile var listener: (() -> Unit)? = null
  private val actions = mutableListOf<Map<String, String>>()
  private val main = Handler(Looper.getMainLooper())
  private var player: MediaPlayer? = null
  private var vibrator: Vibrator? = null
  private val timeout = Runnable { stopSound() }

  /** The user did `type` (answer, decline) to the call in `room`: it waits, and the listener hears. */
  fun act(type: String, room: String) {
    synchronized(this) {
      actions.removeAll { it["room"] == room }
      actions.add(mapOf("type" to type, "room" to room))
    }
    listener?.invoke()
  }

  @Synchronized
  fun take(): List<Map<String, String>> = actions.toList().also { actions.clear() }

  fun ring(context: Context, room: String, name: String, text: String, channel: String) {
    val manager = NotificationManagerCompat.from(context)
    if (!manager.areNotificationsEnabled())
      return
    ensureChannel(manager, channel)
    val launch = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return
    val flags = PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
    // Opening it shows the call ringing in the app; 接听 also answers it there.
    val open = PendingIntent.getActivity(context, 1, Intent(launch).putExtra(EXTRA_ROOM, room), flags)
    val answer = PendingIntent.getActivity(
      context, 2, Intent(launch).putExtra(EXTRA_ROOM, room).putExtra(EXTRA_ANSWER, true), flags
    )
    val decline = PendingIntent.getBroadcast(
      context, 3,
      Intent(context, DeclineReceiver::class.java).setAction(ACTION_DECLINE).putExtra(EXTRA_ROOM, room),
      flags
    )
    val caller = Person.Builder().setName(name).setImportant(true).build()
    val notification = NotificationCompat.Builder(context, CHANNEL_ID)
      .setSmallIcon(R.drawable.call_keep_alive_notification)
      .setContentTitle(name)
      .setContentText(text)
      .setStyle(NotificationCompat.CallStyle.forIncomingCall(caller, decline, answer))
      .setCategory(NotificationCompat.CATEGORY_CALL)
      .setPriority(NotificationCompat.PRIORITY_MAX)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setContentIntent(open)
      .setFullScreenIntent(open, true)
      .setOngoing(true)
      .setTimeoutAfter(RING_MS)
      .build()
    try {
      manager.notify(NOTIFICATION_ID, notification)
    } catch (error: SecurityException) {
      // The notification permission withdrawn: the call rings in the app once it is opened.
      return
    }
    main.post { startSound(context.applicationContext) }
  }

  /** Made once; made again it keeps the user's settings and takes the name in the app's language now. */
  private fun ensureChannel(manager: NotificationManagerCompat, name: String) {
    manager.createNotificationChannel(
      NotificationChannelCompat.Builder(CHANNEL_ID, NotificationManagerCompat.IMPORTANCE_HIGH)
        .setName(name)
        .setSound(null, null)
        .setVibrationEnabled(false)
        .setShowBadge(false)
        .build()
    )
  }

  fun stop(context: Context) {
    NotificationManagerCompat.from(context).cancel(NOTIFICATION_ID)
    main.post { stopSound() }
  }

  private fun startSound(context: Context) {
    stopSound()
    val ringer = (context.getSystemService(Context.AUDIO_SERVICE) as AudioManager).ringerMode
    if (ringer == AudioManager.RINGER_MODE_SILENT)
      return
    main.postDelayed(timeout, RING_MS)
    vibrator = (
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S)
        (context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as VibratorManager).defaultVibrator
      else
        @Suppress("DEPRECATION") (context.getSystemService(Context.VIBRATOR_SERVICE) as Vibrator)
      ).also { it.vibrate(VibrationEffect.createWaveform(longArrayOf(0, 1000, 1000), 0)) }
    if (ringer != AudioManager.RINGER_MODE_NORMAL)
      return
    player = try {
      MediaPlayer().apply {
        setAudioAttributes(
          AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build()
        )
        setDataSource(context, Uri.parse("android.resource://${context.packageName}/${R.raw.xim_call_ring}"))
        isLooping = true
        prepare()
        start()
      }
    } catch (error: Exception) {
      // Unplayable here: the notification and the vibration still say the call.
      null
    }
  }

  private fun stopSound() {
    main.removeCallbacks(timeout)
    player?.run {
      try { stop() } catch (error: IllegalStateException) {}
      release()
    }
    player = null
    vibrator?.cancel()
    vibrator = null
  }

  /**
   * The app opened from the notification (`intent`): the ringing stops, and 接听 answers. Its extras
   * are taken off, so that the app coming to the front again later does not answer again.
   */
  fun opened(context: Context, intent: Intent?) {
    val room = intent?.getStringExtra(EXTRA_ROOM) ?: return
    val answered = intent.getBooleanExtra(EXTRA_ANSWER, false)
    intent.removeExtra(EXTRA_ROOM)
    intent.removeExtra(EXTRA_ANSWER)
    stop(context)
    if (answered)
      act("answer", room)
  }
}

/** 拒接, without opening the app. */
class DeclineReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val room = intent.getStringExtra(IncomingCall.EXTRA_ROOM) ?: return
    IncomingCall.stop(context)
    IncomingCall.act("decline", room)
  }
}
