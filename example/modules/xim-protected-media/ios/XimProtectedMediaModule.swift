import ExpoModulesCore

struct ProtectedMediaSource: Record {
  @Field var lease: String = ""
  @Field var size: Double = 0
  @Field var mime: String = ""
}
public final class XimProtectedMediaModule: Module {
  public func definition() -> ModuleDefinition {
    Name("XimProtectedMedia")
    View(ProtectedMediaView.self) {
      Events("onRead", "onCancel", "onFailure")
      Prop("source") { (view: ProtectedMediaView, source: ProtectedMediaSource?) in view.configure(source) }
      AsyncFunction("respond") { (view: ProtectedMediaView, lease: String, request: String, bytes: String?) in
        view.respond(lease, request, bytes)
      }
      AsyncFunction("close") { (view: ProtectedMediaView) in view.close() }
    }
  }
}
