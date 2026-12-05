package com.forgelab.xim.media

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
