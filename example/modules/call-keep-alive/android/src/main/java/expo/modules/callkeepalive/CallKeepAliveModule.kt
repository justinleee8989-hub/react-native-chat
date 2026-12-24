package expo.modules.callkeepalive

import android.content.Intent
import androidx.core.content.ContextCompat
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext
import com.facebook.react.bridge.UiThreadUtil
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import com.facebook.react.jstasks.HeadlessJsTaskContext
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class CallKeepAliveModule : Module() {
  // The headless JS task held open while the service runs: React Native pauses JS timers once the
  // app leaves the screen unless one is, and the call's heartbeats run on them.
  private var task = 0
  // This module's listener: a reload makes a new module, which may set its own before this one is
  // destroyed, so this one takes away only its own.
  private val listener = { sendEvent("onIncomingCallAction", mapOf<String, Any>()) }

  override fun definition() = ModuleDefinition {
    Name("CallKeepAlive")
    Events("onIncomingCallAction")

    OnCreate {
      IncomingCall.listener = listener
    }

    // A one-to-one call ringing while the app is in the background (IncomingCall).
    Function("ring") { room: String, name: String, text: String, channel: String ->
      appContext.reactContext?.let { IncomingCall.ring(it, room, name, text, channel) }
      Unit
    }

    Function("stopRinging") {
      appContext.reactContext?.let { IncomingCall.stop(it) }
      Unit
    }

    /** What the user did in the incoming-call notification since last asked: 接听 or 拒接, by room. */
    Function("takeCallActions") {
      IncomingCall.take()
    }

    OnNewIntent { intent ->
      appContext.reactContext?.let { IncomingCall.opened(it, intent) }
    }

    OnActivityEntersForeground {
      val context = appContext.reactContext ?: return@OnActivityEntersForeground
      IncomingCall.opened(context, appContext.currentActivity?.intent)
    }

    // Starts the call's foreground service, or updates its notification and the media it covers.
    // Android lets it start only while the app is in front; it returns whether it started.
    Function("start") { title: String, text: String, channel: String, camera: Boolean ->
      val context = appContext.reactContext ?: return@Function false
      val types = CallService.types(context, camera)
      val intent = Intent(context, CallService::class.java)
      if (types == 0) {
        stop()
        return@Function false
      }
      intent
        .putExtra(CallService.TITLE, title)
        .putExtra(CallService.TEXT, text)
        .putExtra(CallService.CHANNEL, channel)
        .putExtra(CallService.TYPES, types)
      try {
        ContextCompat.startForegroundService(context, intent)
      } catch (error: Exception) {
        // Refused in the background: a service started in front (as the call rang) keeps going.
        return@Function false
      }
      holdTimers()
      true
    }

    Function("stop") {
      stop()
    }

    OnDestroy {
      if (IncomingCall.listener === listener)
        IncomingCall.listener = null
      stop()
    }
  }

  private fun holdTimers() {
    val react = appContext.reactContext as? ReactContext ?: return
    UiThreadUtil.runOnUiThread {
      val tasks = HeadlessJsTaskContext.getInstance(react)
      if (task == 0 || !tasks.isTaskRunning(task))
        task = tasks.startTask(HeadlessJsTaskConfig(TASK, Arguments.createMap(), 0, true))
    }
  }

  private fun stop() {
    val context = appContext.reactContext ?: return
    context.stopService(Intent(context, CallService::class.java))
    val react = context as? ReactContext ?: return
    UiThreadUtil.runOnUiThread {
      if (task != 0)
        HeadlessJsTaskContext.getInstance(react).finishTask(task)
      task = 0
    }
  }

  companion object {
    const val TASK = "CallKeepAlive"
  }
}
