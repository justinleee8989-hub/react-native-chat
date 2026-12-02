import XCTest
import Darwin
import ObjectiveC

// This target only drives the installed application and exchanges public pairing
// payloads with the owned loopback QA controller. It never calls product methods.
final class MainLifecycleUITests: XCTestCase {
  private var base = ""
  private var token = ""

  private func control(_ event: String, _ body: [String: Any] = [:]) throws -> [String: Any] {
    var request = URLRequest(url: URL(string: base + "/__native/" + event)!)
    request.httpMethod = "POST"
    request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization")
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.httpBody = try JSONSerialization.data(withJSONObject: body)
    request.timeoutInterval = 15
    let done = DispatchSemaphore(value: 0)
    var answer: [String: Any]?
    var failure: Error?
    URLSession.shared.dataTask(with: request) { data, response, error in
      defer { done.signal() }
      if let error = error { failure = error; return }
      guard (response as? HTTPURLResponse)?.statusCode == 200, let data = data else {
        failure = NSError(domain: "OwnedController", code: 1); return
      }
      do { answer = try JSONSerialization.jsonObject(with: data) as? [String: Any] }
      catch { failure = error }
    }.resume()
    guard done.wait(timeout: .now() + 20) == .success else { throw NSError(domain: "OwnedControllerTimeout", code: 2) }
    if let failure = failure { throw failure }
    return answer ?? [:]
  }

  @MainActor
  private func dismissSavePasswordPrompt(_ app: XCUIApplication) -> Bool {
    // Password AutoFill can present after login has already navigated. Handle
    // only the recognized Save/Later pair, without accepting permissions.
    for surface in [app, XCUIApplication(bundleIdentifier: "com.apple.springboard")] {
      let later = surface.buttons.matching(NSPredicate(format: "label IN %@", ["以后", "Later", "Not Now"])).firstMatch
      let save = surface.buttons.matching(NSPredicate(format: "label IN %@", ["保存", "存储", "Save", "Save Password"])).firstMatch
      if later.exists && save.exists && later.isHittable {
        later.tap()
        _ = try? control("phase", ["name": "system-save-password-dismissed"])
        return true
      }
    }
    return false
  }

  @MainActor
  private func dismissKnownWarning(_ app: XCUIApplication) {
    let predicate = NSPredicate(format: "label CONTAINS %@ OR label CONTAINS %@ OR label CONTAINS %@", "[legend-list] recycleItems was not provided", "Cannot create devtools websocket", "Failed to load Camera Devices!")
    for _ in 0..<4 {
      let notices = app.descendants(matching: .any).matching(predicate).allElementsBoundByIndex.filter { $0.exists && $0.frame.height > 0 && $0.frame.height < 100 && app.frame.intersects($0.frame) }
      guard let notice = notices.first else { return }
      let close = app.descendants(matching: .any).matching(identifier: "logbox_dismiss_button_warn").firstMatch
      if close.exists && close.isHittable { close.tap() }
      else {
        // RN LogBox's observed notification has a 20pt trailing close control.
        app.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0)).withOffset(CGVector(dx: app.frame.width - 32, dy: notice.frame.midY - app.frame.minY)).tap()
      }
      _ = try? control("phase", ["name": "known-development-warning-dismissed"])
      Thread.sleep(forTimeInterval: 0.3)
    }
  }

  @MainActor
  private func button(_ app: XCUIApplication, _ labels: [String], timeout: TimeInterval = 45) -> XCUIElement {
    _ = dismissSavePasswordPrompt(app)
    dismissKnownWarning(app)
    let query = app.buttons.matching(NSPredicate(format: "label IN %@", labels))
    let direct = query.firstMatch
    // Native tab items can be exposed as an Other element rather than Button.
    let element = direct.exists ? direct : app.descendants(matching: .any).matching(NSPredicate(format: "label IN %@", labels)).firstMatch
    let deadline = Date().addingTimeInterval(timeout)
    while !element.exists && Date() < deadline {
      _ = dismissSavePasswordPrompt(app)
      Thread.sleep(forTimeInterval: 0.5)
    }
    _ = dismissSavePasswordPrompt(app)
    let present = element.exists
    if !present {
      let tree = XCTAttachment(string: app.debugDescription)
      tree.name = "failure-accessibility-private"
      tree.lifetime = .keepAlways
      add(tree)
    }
    XCTAssertTrue(present, "Expected product action is absent")
    var scrolls = 0
    while !element.isHittable && Date() < deadline {
      let dismissed = dismissSavePasswordPrompt(app)
      if !dismissed && scrolls < 8 {
        if app.keyboards.count > 0 {
          app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.45)).press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.2)))
          scrolls += 1
        } else if !app.frame.intersects(element.frame) {
          app.swipeUp()
          scrolls += 1
        }
      }
      Thread.sleep(forTimeInterval: 0.5)
    }
    XCTAssertTrue(element.isHittable, "Product action cannot be tapped")
    return element
  }

  @MainActor
  private func text(_ app: XCUIApplication, _ labels: [String], timeout: TimeInterval = 45) {
    // RN groups message rows as accessible elements; the visible label need not
    // be exposed as a StaticText node on every render.
    let predicate = labels.count == 1 && labels[0].hasPrefix("XIMQA")
      ? NSPredicate(format: "label CONTAINS %@", labels[0])
      : NSPredicate(format: "label IN %@", labels)
    let query = app.descendants(matching: .any).matching(predicate)
    XCTAssertTrue(query.firstMatch.waitForExistence(timeout: timeout), "Expected product status is absent")
    _ = try? control("status-metadata", ["syntheticMessage": labels.first?.hasPrefix("XIMQA") ?? false, "types": query.allElementsBoundByIndex.map { String(describing: $0.elementType) }])
  }

  @MainActor
  private func field(_ app: XCUIApplication, _ labels: [String], secure: Bool = false) -> XCUIElement {
    let predicate = NSPredicate(format: "label IN %@", labels)
    let input = (secure ? app.secureTextFields : app.textFields).matching(predicate).firstMatch
    XCTAssertTrue(input.waitForExistence(timeout: 30), "Expected reset field missing")
    for _ in 0..<8 {
      if input.isHittable { break }
      app.swipeUp()
    }
    XCTAssertTrue(input.isHittable)
    return input
  }

  @MainActor
  private func openRoute(_ app: XCUIApplication, _ route: String) throws {
    _ = try control("open-route", ["route": route])
    let deadline = Date().addingTimeInterval(8)
    while Date() < deadline {
      for surface in [app, XCUIApplication(bundleIdentifier: "com.apple.springboard")] {
        for alert in surface.alerts.allElementsBoundByIndex {
          let target = alert.label.contains("XIM") || alert.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "XIM")).firstMatch.exists
          let open = alert.buttons.matching(NSPredicate(format: "label IN %@", ["Open", "打开"])).firstMatch
          let cancel = alert.buttons.matching(NSPredicate(format: "label IN %@", ["Cancel", "取消"])).firstMatch
          if target && open.exists && cancel.exists && open.isHittable {
            open.tap()
            _ = try control("phase", ["name": "system-open-xim-confirmed"])
            return
          }
        }
      }
      Thread.sleep(forTimeInterval: 0.25)
    }
  }

  @MainActor
  private func send(_ app: XCUIApplication, _ value: String) throws {
    dismissKnownWarning(app)
    let inputs = app.descendants(matching: .any).matching(NSPredicate(format: "identifier IN %@ OR label IN %@", ["Message", "消息"], ["Message", "消息"]))
    let input = inputs.firstMatch
    XCTAssertTrue(input.waitForExistence(timeout: 45), "Message composer missing")
    _ = try control("input-metadata", ["candidates": inputs.allElementsBoundByIndex.map { ["type": String(describing: $0.elementType), "identifier": $0.identifier, "label": $0.label, "hittable": $0.isHittable] }])
    XCTAssertTrue(input.isHittable, "Message composer not hittable")
    input.tap()
    app.typeText(value)
    XCTAssertEqual(input.value as? String, value, "Synthetic message input incomplete")
    button(app, ["send", "Send", "发送"]).tap()
    text(app, [value], timeout: 120)
    let cleared = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value != %@", value), object: input)
    XCTAssertEqual(XCTWaiter.wait(for: [cleared], timeout: 30), .completed)
  }

  @MainActor
  func testRemoteEncryptedVideoPlaybackSeekAndCorruption() throws {
    continueAfterFailure = false
    // Disable only XCTest's pre/post-event idle wait in this isolated runner.
    // AVKit fades controls while the default wait runs; product animations and
    // all playback, range, corruption and cleanup assertions remain unchanged.
    let processClass = try XCTUnwrap(NSClassFromString("XCUIApplicationProcess"))
    var replaced: [(Method, IMP, IMP)] = []
    defer { for (method, original, replacement) in replaced { method_setImplementation(method, original); imp_removeBlock(replacement) } }
    for selector in ["shouldSkipPreEventQuiescence", "shouldSkipPostEventQuiescence"] {
      let method = try XCTUnwrap(class_getInstanceMethod(processClass, NSSelectorFromString(selector)))
      XCTAssertEqual(method_getNumberOfArguments(method), 2)
      let block: @convention(block) (AnyObject) -> Bool = { _ in true }
      let replacement = imp_implementationWithBlock(block)
      let original = method_setImplementation(method, replacement)
      replaced.append((method, original, replacement))
    }
    // XCTest's process-wide idle budget belongs to this isolated QA runner.
    // Keep product animations unchanged and assert actual UI readiness below.
    // Same timeout functions used by Appium WebDriverAgent FBXCAXClientProxy.
    let symbols = dlopen(nil, RTLD_NOW)
    defer { if let symbols = symbols { dlclose(symbols) } }
    let getAddress = try XCTUnwrap(dlsym(symbols, "_XCTApplicationStateTimeout"))
    let setAddress = try XCTUnwrap(dlsym(symbols, "_XCTSetApplicationStateTimeout"))
    let getTimeout = unsafeBitCast(getAddress, to: (@convention(c) () -> Double).self)
    let setTimeout = unsafeBitCast(setAddress, to: (@convention(c) (Double) -> Void).self)
    let previousTimeout = getTimeout()
    setTimeout(previousTimeout)
    defer { setTimeout(previousTimeout) }
    XCTAssertEqual(getTimeout(), previousTimeout, accuracy: 0.01)
    base = ProcessInfo.processInfo.environment["XIM_QA_CONTROL_URL"]!
    token = ProcessInfo.processInfo.environment["XIM_QA_CONTROL_TOKEN"]!
    let app = XCUIApplication(bundleIdentifier: "com.anonymous.example")
    app.launchArguments = ["-AppleLanguages", "(en)", "-AppleLocale", "en_US", "-RCT_jsLocation", "127.0.0.1:58181"]
    app.launch()
    setTimeout(1)
    button(app, ["Me, tab, 4 of 4", "Me", "我的"], timeout: 120).tap()
    button(app, ["Account security", "账号安全"]).tap()
    button(app, ["End-to-end encryption", "端到端加密"]).tap()
    text(app, ["This device is registered for end-to-end encryption.", "此设备已登记，可用于端到端加密。"], timeout: 90)
    _ = try control("phase", ["name": "native-registered"])
    let config = try control("ready")
    let fileName = config["fileName"] as! String
    try openRoute(app, "chat")
    let media = app.buttons.matching(NSPredicate(format: "label == %@", fileName)).firstMatch
    XCTAssertTrue(media.waitForExistence(timeout: 150), "Encrypted video row missing")
    media.tap()
    let transport = app.buttons.matching(identifier: "Play/Pause").firstMatch
    let failure = app.descendants(matching: .any).matching(NSPredicate(format: "label IN %@", ["Couldn't open the file. Please try again.", "无法打开文件，请重试。"])) .firstMatch
    // The opening tap can precede AVKit readiness. Reveal after loading, within
    // the player rectangle observed on this exact owned simulator; fail on error.
    for _ in 0..<6 {
      if transport.exists { break }
      XCTAssertFalse(failure.exists, "Protected video failed before playback")
      Thread.sleep(forTimeInterval: 3)
      app.coordinate(withNormalizedOffset: CGVector(dx: 0.32, dy: 0.70)).tap()
    }
    let slider = app.sliders.matching(identifier: "Current position").firstMatch
    revealVideoControls(app)
    XCTAssertTrue(transport.exists, "Remote protected video transport missing")
    if transport.label == "Play" { transport.tap() }
    let first = elapsed(slider)
    XCTAssertGreaterThanOrEqual(first, 0)
    var progressing = false
    for _ in 0..<30 {
      Thread.sleep(forTimeInterval: 0.5)
      revealVideoControls(app)
      if elapsed(slider) >= first + 2 { progressing = true; break }
    }
    XCTAssertTrue(progressing, "Remote video playback clock did not advance")
    _ = try control("media-observation", ["phase": "playing", "seconds": elapsed(slider)])
    revealVideoControls(app)
    slider.adjust(toNormalizedSliderPosition: 0.7)
    var sought = false
    for _ in 0..<20 {
      revealVideoControls(app)
      if (35...55).contains(elapsed(slider)) { sought = true; break }
      Thread.sleep(forTimeInterval: 0.5)
    }
    XCTAssertTrue(sought, "Remote video seek did not reach target")
    _ = try control("media-observation", ["phase": "seek", "seconds": elapsed(slider)])
    revealVideoControls(app)
    if transport.label == "Pause" { transport.tap() }
    let paused = elapsed(slider)
    Thread.sleep(forTimeInterval: 1)
    XCTAssertEqual(elapsed(slider), paused)
    _ = try control("media-observation", ["phase": "paused", "seconds": paused])
    let shot = XCTAttachment(screenshot: app.screenshot());shot.name="remote-video-playing-private";shot.lifetime = .keepAlways;add(shot)
    try openRoute(app, "encryption")
    XCTAssertFalse(slider.exists)
    var cleaned = false
    for _ in 0..<60 {
      cleaned = try control("media-closed")["ready"] as? Bool == true
      if cleaned { break }
      Thread.sleep(forTimeInterval: 0.5)
    }
    XCTAssertTrue(cleaned, "Leaving playback did not clear owned temporary media")
    _ = try control("phase", ["name": "native-remote-video-closed"])
    _ = try control("media-corrupt")
    try openRoute(app, "chat")
    if media.waitForExistence(timeout: 10) { media.tap() }
    text(app, ["Couldn't open the file. Please try again.", "无法打开文件，请重试。"], timeout: 90)
    XCTAssertFalse(slider.exists)
    _ = try control("phase", ["name": "native-remote-video-corruption-rejected"])
    _ = try control("complete")
  }

  @MainActor
  private func revealVideoControls(_ app: XCUIApplication) {
    let slider = app.sliders.matching(identifier: "Current position").firstMatch
    if !slider.exists {
      // Tap above the transport buttons: a center tap starts/stops playback.
      // AVKit auto-hides controls while playing; querying a debug tree can span
      // that entire window, so record attachments only after pausing.
      app.coordinate(withNormalizedOffset: CGVector(dx: 0.32, dy: 0.70)).tap()
      XCTAssertTrue(slider.waitForExistence(timeout: 3), "Remote protected video timeline missing")
    }
  }

  @MainActor
  private func elapsed(_ slider: XCUIElement) -> Int {
    guard slider.exists, let value = slider.value as? String else { return -1 }
    let first = String(value.split(separator: " ").first ?? "")
    if let seconds = Int(first) { return seconds }
    let parts = first.split(separator: ":").compactMap { Int($0) }
    return parts.count == 2 ? parts[0] * 60 + parts[1] : -1
  }
}
