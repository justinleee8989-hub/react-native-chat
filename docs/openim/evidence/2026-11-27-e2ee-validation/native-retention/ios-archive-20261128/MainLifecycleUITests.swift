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
  private func dismissSavePasswordPrompt(_ app: XCUIApplication) {
    // Password AutoFill can present after login has already navigated. Handle
    // only the recognized Save/Later pair, without accepting permissions.
    for surface in [app, XCUIApplication(bundleIdentifier: "com.apple.springboard")] {
      let later = surface.buttons.matching(NSPredicate(format: "label IN %@", ["以后", "Later", "Not Now"])).firstMatch
      let save = surface.buttons.matching(NSPredicate(format: "label IN %@", ["保存", "存储", "Save", "Save Password"])).firstMatch
      if later.exists && save.exists && later.isHittable {
        later.tap()
        _ = try? control("phase", ["name": "system-save-password-dismissed"])
      }
    }
  }

  @MainActor
  private func button(_ app: XCUIApplication, _ labels: [String], timeout: TimeInterval = 45) -> XCUIElement {
    dismissSavePasswordPrompt(app)
    let query = app.buttons.matching(NSPredicate(format: "label IN %@", labels))
    let direct = query.firstMatch
    // Native tab items can be exposed as an Other element rather than Button.
    let element = direct.exists ? direct : app.descendants(matching: .any).matching(NSPredicate(format: "label IN %@", labels)).firstMatch
    let deadline = Date().addingTimeInterval(timeout)
    while !element.exists && Date() < deadline {
      dismissSavePasswordPrompt(app)
      Thread.sleep(forTimeInterval: 0.5)
    }
    dismissSavePasswordPrompt(app)
    let present = element.exists
    if !present {
      let tree = XCTAttachment(string: app.debugDescription)
      tree.name = "failure-accessibility-private"
      tree.lifetime = .keepAlways
      add(tree)
    }
    XCTAssertTrue(present, "Expected product action is absent")
    for _ in 0..<5 {
      if element.isHittable { break }
      app.swipeUp()
    }
    XCTAssertTrue(element.isHittable, "Product action cannot be tapped")
    return element
  }

  @MainActor
  private func text(_ app: XCUIApplication, _ labels: [String], timeout: TimeInterval = 45) {
    XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label IN %@", labels)).firstMatch.waitForExistence(timeout: timeout), "Expected product status is absent")
  }

  @MainActor
  func testRestoreAndDeleteSelectedArchive() throws {
    continueAfterFailure = false
    base = ProcessInfo.processInfo.environment["XIM_QA_CONTROL_URL"]!
    token = ProcessInfo.processInfo.environment["XIM_QA_CONTROL_TOKEN"]!
    let actor = try control("configuration")
    let app = XCUIApplication(bundleIdentifier: "com.anonymous.example")
    app.launchArguments = ["-AppleLanguages", "(en)", "-AppleLocale", "en_US", "-RCT_jsLocation", "127.0.0.1:58181"]
    app.launch()
    XCTAssertTrue(app.wait(for: .runningForeground, timeout: 30), "Native app is not foreground")
    XCTAssertTrue(app.windows.firstMatch.waitForExistence(timeout: 30), "Native window is not ready")
    _ = try control("phase", ["name": "native-launched"])
    let email = app.textFields.matching(NSPredicate(format: "label IN %@", ["Email", "邮箱账号"])).firstMatch
    XCTAssertTrue(email.waitForExistence(timeout: 90), "Native login form did not appear")
    email.tap()
    if let previous = email.value as? String, previous.contains("@"), previous != email.placeholderValue {
      email.press(forDuration: 1.2)
      let selectAll = app.buttons.matching(NSPredicate(format: "label IN %@", ["Select All", "全选"])).firstMatch
      if selectAll.waitForExistence(timeout: 3) { selectAll.tap() }
      else { app.menuItems.matching(NSPredicate(format: "label IN %@", ["Select All", "全选"])).firstMatch.tap() }
      email.typeText(XCUIKeyboardKey.delete.rawValue)
      XCTAssertTrue((email.value as? String ?? "").isEmpty || email.value as? String == email.placeholderValue, "Previous synthetic login was not cleared")
    }
    for character in actor["email"] as! String { email.typeText(String(character)) }
    let actualEmail = email.value as? String ?? ""
    let emailMatches = actualEmail == actor["email"] as? String
    _ = try control("input-observation", ["emailMatches": emailMatches, "emailLength": actualEmail.count])
    XCTAssertTrue(emailMatches, "Native input differs from the synthetic account before login")
    let password = app.secureTextFields.matching(NSPredicate(format: "label IN %@", ["Password", "密码"])).firstMatch
    XCTAssertTrue(password.exists)
    password.tap()
    for character in actor["password"] as! String { password.typeText(String(character)) }
    let passwordLength = (password.value as? String ?? "").count
    _ = try control("input-observation", ["passwordValueLength": passwordLength])
    XCTAssertEqual(passwordLength, (actor["password"] as! String).count, "Secure input length differs before login")
    button(app, ["Sign in", "登录"]).tap()
    _ = try control("phase", ["name": "native-login-submitted"])
    let laterLabels = ["以后", "Later", "Not Now"]
    let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    let systemLater = springboard.buttons.matching(NSPredicate(format: "label IN %@", laterLabels)).firstMatch
    let appLater = app.buttons.matching(NSPredicate(format: "label IN %@", laterLabels)).firstMatch
    if systemLater.waitForExistence(timeout: 8) { systemLater.tap() }
    else if appLater.waitForExistence(timeout: 3) { appLater.tap() }
    _ = try control("phase", ["name": "native-password-prompt-handled"])
    _ = try control("accessibility", ["tree": app.debugDescription])
    button(app, ["Me, tab, 4 of 4", "Me", "我的"], timeout: 90).tap()
    button(app, ["Account security", "账号安全"]).tap()
    button(app, ["End-to-end encryption", "端到端加密"]).tap()
    _ = try control("phase", ["name": "native-encryption-settings"])
    button(app, ["Authorize with another device", "通过另一台设备授权"], timeout: 90).tap()
    button(app, ["New device pairing payload", "新设备授权码"], timeout: 90).tap()
    let payload = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "xim-pair:v1:")).firstMatch
    XCTAssertTrue(payload.waitForExistence(timeout: 20), "Public pairing payload is absent")
    let pairingText = payload.label
    let signed = try JSONSerialization.jsonObject(with: Data(pairingText.dropFirst("xim-pair:v1:".count).utf8)) as! [String: Any]
    let oldDevice = (signed["request"] as! [String: Any])["device"] as! String
    _ = try control("pairing", ["payload": pairingText])
    text(app, ["This device is registered for end-to-end encryption.", "此设备已登记，可用于端到端加密。"], timeout: 120)
    let originalFiles = try control("inventory")["files"] as! [String]
    XCTAssertEqual(originalFiles.count, 1, "Fresh owned device must have one encrypted database")
    _ = try control("paired")
    // The controller revokes this device only after observing actual registration.
    XCTAssertTrue(email.waitForExistence(timeout: 120), "Revoked native device did not return to login")
    text(app, ["This device’s encryption identity was revoked or has expired.", "此设备的加密身份已撤销或已过期。"], timeout: 30)
    _ = try control("revoked")
    XCTAssertEqual(try control("inventory")["files"] as! [String], originalFiles, "Revocation removed old database")
    var recovery: [String: Any] = [:]
    let deadline = Date().addingTimeInterval(120)
    repeat {
      recovery = try control("recovery")
      if recovery["ready"] as? Bool == true { break }
      Thread.sleep(forTimeInterval: 0.5)
    } while Date() < deadline
    XCTAssertEqual(recovery["ready"] as? Bool, true, "Primary key rotation did not finish")
    XCTAssertEqual(email.value as? String, actor["email"] as? String, "Relogin changed synthetic account")
    password.tap()
    for character in actor["password"] as! String { password.typeText(String(character)) }
    button(app, ["Sign in", "登录"]).tap()
    button(app, ["Me, tab, 4 of 4", "Me", "我的"], timeout: 90).tap()
    button(app, ["Account security", "账号安全"]).tap()
    button(app, ["End-to-end encryption", "端到端加密"]).tap()
    let codeInput = app.secureTextFields.matching(NSPredicate(format: "label IN %@", ["Recovery code", "恢复码"])).firstMatch
    XCTAssertTrue(codeInput.waitForExistence(timeout: 60), "Recovery input is absent")
    codeInput.tap()
    for character in recovery["code"] as! String { codeInput.typeText(String(character)) }
    recovery.removeAll()
    button(app, ["Restore with recovery code", "使用恢复码恢复"]).tap()
    text(app, ["This device is registered for end-to-end encryption.", "此设备已登记，可用于端到端加密。"], timeout: 120)
    let recoveredFiles = try control("inventory")["files"] as! [String]
    XCTAssertEqual(recoveredFiles.count, 2)
    XCTAssertTrue(Set(originalFiles).isSubset(of: Set(recoveredFiles)))
    let currentFiles = recoveredFiles.filter { !originalFiles.contains($0) }
    let deleteLabels = ["Delete this old database", "删除这份旧数据库"]
    button(app, deleteLabels).tap()
    let modal = app.otherElements["confirmation-modal"]
    XCTAssertTrue(modal.waitForExistence(timeout: 15), "Archive confirmation is absent")
    button(app, ["Cancel", "取消"]).tap()
    XCTAssertEqual(try control("inventory")["files"] as! [String], recoveredFiles, "Cancel removed storage")
    _ = try control("phase", ["name": "ios-archive-cancel-preserved"])
    button(app, deleteLabels).tap()
    XCTAssertTrue(modal.waitForExistence(timeout: 15))
    XCTAssertTrue(modal.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", oldDevice)).firstMatch.exists, "Confirmation targets another archive")
    let confirm = modal.buttons.matching(NSPredicate(format: "label IN %@", deleteLabels)).firstMatch
    XCTAssertTrue(confirm.isHittable); confirm.tap()
    var remaining: [String] = []
    let deleteDeadline = Date().addingTimeInterval(30)
    repeat {
      remaining = try control("inventory")["files"] as! [String]
      if remaining == currentFiles { break }
      Thread.sleep(forTimeInterval: 0.5)
    } while Date() < deleteDeadline
    XCTAssertEqual(remaining, currentFiles, "Deletion changed current database or retained selected archive")
    _ = try control("phase", ["name": "ios-selected-old-database-deleted"])
    app.terminate(); app.launch()
    button(app, ["Me, tab, 4 of 4", "Me", "我的"], timeout: 90).tap()
    button(app, ["Account security", "账号安全"]).tap()
    button(app, ["End-to-end encryption", "端到端加密"]).tap()
    text(app, ["This device is registered for end-to-end encryption.", "此设备已登记，可用于端到端加密。"], timeout: 90)
    XCTAssertEqual(try control("inventory")["files"] as! [String], currentFiles)
    _ = try control("archive-complete")
    app.terminate()
  }
}
