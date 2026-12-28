package com.forgelab.xim.media

import android.view.WindowManager
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record

class ProtectedMediaSource : Record {
  @Field var lease: String = ""
  @Field var size: Double = 0.0
  @Field var mime: String = ""
  @Field var autoPlay: Boolean = false
}
class XimProtectedMediaModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("XimProtectedMedia")
    // 隐私与安全 → 隐私屏幕: no screenshots or screen recording of the app, and a blank picture in
    // the recent apps (FRONTEND_SECURITY_REVIEW_2026-12-24.md 低-5).
    AsyncFunction("setSecureScreen") { enabled: Boolean ->
      val window = appContext.currentActivity?.window ?: return@AsyncFunction false
      if (enabled)
        window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
      else
        window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
      true
    }.runOnQueue(Queues.MAIN)
    View(ProtectedMediaView::class) {
      Events("onRead", "onCancel", "onFailure", "onStatus", "onClose")
      Prop("source") { view: ProtectedMediaView, source: ProtectedMediaSource? -> view.configure(source) }
      Prop("controls") { view: ProtectedMediaView, controls: Boolean? -> view.setControls(controls ?: true) }
      AsyncFunction("play") { view: ProtectedMediaView -> view.play() }.runOnQueue(Queues.MAIN)
      AsyncFunction("pause") { view: ProtectedMediaView -> view.pause() }.runOnQueue(Queues.MAIN)
      AsyncFunction("respond") { view: ProtectedMediaView, lease: String, request: String, bytes: String? -> view.respond(lease, request, bytes) }.runOnQueue(Queues.MAIN)
      AsyncFunction("close") { view: ProtectedMediaView -> view.close() }.runOnQueue(Queues.MAIN)
      OnViewDestroys { view: ProtectedMediaView -> view.close() }
    }
  }
}
