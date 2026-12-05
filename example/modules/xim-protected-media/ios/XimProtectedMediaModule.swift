import ExpoModulesCore

struct ProtectedMediaSource: Record {
  @Field var lease: String = ""
  @Field var size: Double = 0
  @Field var mime: String = ""
  @Field var autoPlay: Bool = false
}
public final class XimProtectedMediaModule: Module {
  public func definition() -> ModuleDefinition {
    Name("XimProtectedMedia")
    View(ProtectedMediaView.self) {
      Events("onRead", "onCancel", "onFailure", "onStatus", "onClose")
      Prop("source") { (view: ProtectedMediaView, source: ProtectedMediaSource?) in view.configure(source) }
      Prop("controls") { (view: ProtectedMediaView, controls: Bool?) in view.setControls(controls ?? true) }
      AsyncFunction("respond") { (view: ProtectedMediaView, lease: String, request: String, bytes: String?) in
        view.respond(lease, request, bytes)
      }
      AsyncFunction("play") { (view: ProtectedMediaView) in view.play() }.runOnQueue(.main)
      AsyncFunction("pause") { (view: ProtectedMediaView) in view.pause() }.runOnQueue(.main)
      AsyncFunction("close") { (view: ProtectedMediaView) in view.close() }
    }
  }
}
