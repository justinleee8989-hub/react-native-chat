import AVFoundation
import ExpoModulesCore

public final class XimCallKitModule: Module {
  public func definition() -> ModuleDefinition {
    Name("XimCallKit")
    Events("onEvent", "onToken")
    OnStartObserving("onEvent") {
      guard #available(iOS 17.4, *) else { return }
      CallCenter.shared.onEvent = { [weak self] event in self?.sendEvent("onEvent", event) }
    }
    OnStopObserving("onEvent") {
      guard #available(iOS 17.4, *) else { return }
      CallCenter.shared.onEvent = nil
    }
    OnStartObserving("onToken") {
      guard #available(iOS 17.4, *) else { return }
      CallCenter.shared.onToken = { [weak self] token in self?.sendEvent("onToken", ["token": token]) }
    }
    OnStopObserving("onToken") {
      guard #available(iOS 17.4, *) else { return }
      CallCenter.shared.onToken = nil
    }
    /**
     * Whether calls ring in the system's call banner (LiveCommunicationKit): iOS 17.4 and later,
     * in every region. Earlier, a call rings in its notification.
     */
    AsyncFunction("available") { () -> Bool in
      if #available(iOS 17.4, *) { return true }
      return false
    }
    AsyncFunction("enable") {
      if #available(iOS 17.4, *) { CallCenter.shared.enable() }
    }.runOnQueue(.main)
    AsyncFunction("disable") {
      if #available(iOS 17.4, *) { CallCenter.shared.disable() }
    }.runOnQueue(.main)
    AsyncFunction("token") { () -> String in
      if #available(iOS 17.4, *) { return CallCenter.shared.token }
      return ""
    }.runOnQueue(.main)
    AsyncFunction("setNames") { (names: [String: String]) in
      if #available(iOS 17.4, *) { CallCenter.shared.setNames(names) }
    }.runOnQueue(.main)
    AsyncFunction("setMuted") { (room: String, muted: Bool) in
      if #available(iOS 17.4, *) { CallCenter.shared.setMuted(room, muted: muted) }
    }.runOnQueue(.main)
    AsyncFunction("reportEnded") { (room: String, outcome: String) in
      if #available(iOS 17.4, *) { CallCenter.shared.reportEnded(room, outcome: outcome) }
    }.runOnQueue(.main)
  }
}
