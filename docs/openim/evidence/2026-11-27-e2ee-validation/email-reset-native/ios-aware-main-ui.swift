import XCTest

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
  private func button(_ app: XCUIApplication, _ labels: [String], timeout: TimeInterval = 45) -> XCUIElement {
    _ = dismissSavePasswordPrompt(app)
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
    XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label IN %@", labels)).firstMatch.waitForExistence(timeout: timeout), "Expected product status is absent")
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
  private func confirmReset(_ app: XCUIApplication, _ labels: [String]) {
    let cancel = app.buttons.matching(NSPredicate(format: "label IN %@", ["Cancel", "取消"])).firstMatch
    XCTAssertTrue(cancel.waitForExistence(timeout: 15), "Reset confirmation is not open")
    let deadline = Date().addingTimeInterval(10)
    while !cancel.isHittable && Date() < deadline { Thread.sleep(forTimeInterval: 0.1) }
    XCTAssertTrue(cancel.isHittable)
    let warning = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@ OR label BEGINSWITH %@", "Use device pairing or your recovery code first", "仍有旧设备或恢复码时")).allElementsBoundByIndex.filter { $0.isHittable }
    XCTAssertFalse(warning.isEmpty, "Reset warning is not visible")
    let actions = app.buttons.matching(NSPredicate(format: "label IN %@", labels)).allElementsBoundByIndex.filter { $0.isHittable }
    XCTAssertEqual(actions.count, 1, "Only modal reset confirmation may be selected")
    actions[0].tap()
  }

  @MainActor
  func testActualEmailResetAndRetainedDatabase() throws {
    continueAfterFailure = false
    base = ProcessInfo.processInfo.environment["XIM_QA_CONTROL_URL"]!
    token = ProcessInfo.processInfo.environment["XIM_QA_CONTROL_TOKEN"]!
    let initial = try control("baseline")["files"] as! [String]
    XCTAssertEqual(initial.count, 2)
    let email = try control("configuration")["email"] as! String
    let app = XCUIApplication(bundleIdentifier: "com.anonymous.example")
    app.launchArguments = ["-AppleLanguages", "(en)", "-AppleLocale", "en_US", "-RCT_jsLocation", "127.0.0.1:58181"]
    app.launch()
    button(app, ["Me, tab, 4 of 4", "Me", "我的"], timeout: 90).tap()
    button(app, ["Account security", "账号安全"]).tap()
    button(app, ["End-to-end encryption", "端到端加密"]).tap()
    text(app, ["This device is registered for end-to-end encryption.", "此设备已登记，可用于端到端加密。"], timeout: 90)
    _ = try control("phase", ["name": "registered-native-device"])
    let emailInput = field(app, ["Email", "邮箱"])
    emailInput.tap()
    let before = emailInput.value as? String ?? ""
    _ = try control("input-observation", ["stage": "before", "length": before.count, "placeholder": before == emailInput.placeholderValue, "matches": before == email])
    XCTAssertTrue(before.isEmpty || before == emailInput.placeholderValue, "Expected empty reset email")
    for character in email { emailInput.typeText(String(character)) }
    let observed = emailInput.value as? String ?? ""
    _ = try control("input-observation", ["stage": "after", "length": observed.count, "placeholder": observed == emailInput.placeholderValue, "matches": observed == email])
    XCTAssertTrue((emailInput.value as? String) == email, "Synthetic email was not entered fully")
    emailInput.typeText("\n")
    button(app, ["Prepare reset and new recovery code", "准备重置并生成新恢复码"]).tap()
    let recovery = app.staticTexts.matching(NSPredicate(format: "label MATCHES %@", "[A-Z2-7]{4}(-[A-Z2-7]{4}){7}")).firstMatch
    XCTAssertTrue(recovery.waitForExistence(timeout: 60), "New reset recovery code missing")
    var savedRecovery = recovery.label
    XCTAssertEqual(savedRecovery.count, 39)
    _ = try control("phase", ["name": "new-recovery-code-observed"])
    button(app, ["Send code", "发送验证码"]).tap()
    text(app, ["A verification code was sent to your account email.", "验证码已发送至本账号邮箱。"])
    var mail: [String: Any] = [:]
    for _ in 0..<60 {
      mail = try control("verification")
      if mail["ready"] as? Bool == true { break }
      Thread.sleep(forTimeInterval: 0.5)
    }
    XCTAssertEqual(mail["ready"] as? Bool, true)
    let wrong = mail["wrong"] as! String
    var correct = mail["code"] as! String
    let confirm = ["I saved the new code — reset account", "已保存新恢复码，确认重置"]
    let codeInput = field(app, ["Email code", "邮箱验证码"], secure: true)
    codeInput.tap(); for character in wrong { codeInput.typeText(String(character)) }
    button(app, confirm).tap(); confirmReset(app, confirm)
    text(app, ["Incorrect verification code.", "验证码错误"], timeout: 60)
    XCTAssertEqual(try control("wrong-rejected")["verified"] as? Bool, true)
    _ = try control("phase", ["name": "wrong-code-rejected-old-database-retained"])
    button(app, ["Cancel", "取消"]).tap()
    let retryInput = field(app, ["Email code", "邮箱验证码"], secure: true)
    retryInput.tap(); retryInput.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: wrong.count)); for character in correct { retryInput.typeText(String(character)) }
    button(app, confirm).tap(); confirmReset(app, confirm)
    var ready = false
    for _ in 0..<90 {
      ready = try control("verify-success")["ready"] as? Bool == true
      if ready { break }
      Thread.sleep(forTimeInterval: 0.5)
    }
    XCTAssertTrue(ready, "Native reset did not register a replacement while retaining the old database")
    savedRecovery = ""; correct = ""; mail = [:]
    _ = try control("phase", ["name": "valid-code-registered-replacement-device"])
    app.terminate(); app.launch()
    button(app, ["Me, tab, 4 of 4", "Me", "我的"], timeout: 90).tap()
    button(app, ["Account security", "账号安全"]).tap()
    button(app, ["End-to-end encryption", "端到端加密"]).tap()
    text(app, ["This device is registered for end-to-end encryption.", "此设备已登记，可用于端到端加密。"], timeout: 90)
    XCTAssertEqual(try control("reopened")["ready"] as? Bool, true)
    _ = try control("phase", ["name": "reopened-active-with-old-database-retained"])
    app.terminate()
  }
}
