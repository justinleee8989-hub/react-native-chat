import ExpoModulesCore
import UIKit

/** Registers PushKit as the app starts, so a VoIP push that started it is handed over. */
public class XimCallKitAppDelegate: ExpoAppDelegateSubscriber {
  public func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    if #available(iOS 17.4, *) { CallCenter.shared.start() }
    return true
  }
}
