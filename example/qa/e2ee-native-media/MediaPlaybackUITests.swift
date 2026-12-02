import XCTest

// The disposable target launches the separately installed QA app and interacts
// with AVKit controls; no product playback methods are invoked by the test.
final class MediaPlaybackUITests: XCTestCase {
  @MainActor
  func testAuthenticatedPlaybackAndSeek() throws {
    let app = start()
    let slider = timeline(app)
    play(app)
    let first = elapsed(slider)
    let advancing = NSPredicate { _, _ in self.elapsed(slider) > first }
    expectation(for: advancing, evaluatedWith: app)
    waitForExpectations(timeout: 15)
    attach(app, "playing")
    revealControls(app)
    slider.adjust(toNormalizedSliderPosition: 0.7)
    revealControls(app)
    attach(app, "seek-observed")
    let sought = NSPredicate { _, _ in
      self.revealControls(app)
      return (35...55).contains(self.elapsed(slider))
    }
    expectation(for: sought, evaluatedWith: app)
    waitForExpectations(timeout: 10)
    attach(app, "seek-70-percent")
    revealControls(app)
    let transport = app.buttons.matching(identifier: "Play/Pause").firstMatch
    XCTAssertEqual(transport.label, "Pause")
    transport.tap()
    XCTAssertEqual(transport.label, "Play")
    app.buttons["Close protected player"].tap()
    XCTAssertTrue(app.staticTexts["Closed"].waitForExistence(timeout: 5))
    XCTAssertFalse(slider.exists)
    attach(app, "closed")
    app.terminate()
  }

  @MainActor
  func testCorruptedCiphertextClosesPlayer() throws {
    let app = start()
    app.buttons["Start with corrupted ciphertext"].tap()
    XCTAssertTrue(app.staticTexts["Native reader rejected playback"].waitForExistence(timeout: 60))
    XCTAssertFalse(timeline(app).exists)
    XCTAssertFalse(app.buttons["Close protected player"].exists)
    attach(app, "authentication-rejected")
    app.terminate()
  }

  @MainActor
  func testBackgroundClosesPlayer() throws {
    let app = start()
    play(app)
    let slider = timeline(app)
    let first = elapsed(slider)
    expectation(for: NSPredicate { _, _ in self.elapsed(slider) > first }, evaluatedWith: app)
    waitForExpectations(timeout: 15)
    XCUIDevice.shared.press(.home)
    XCTAssertTrue(app.wait(for: .runningBackground, timeout: 10))
    app.activate()
    XCTAssertTrue(app.staticTexts["Closed in background"].waitForExistence(timeout: 10))
    XCTAssertFalse(slider.exists)
    attach(app, "background-closed")
    app.terminate()
  }

  @MainActor
  private func start() -> XCUIApplication {
    continueAfterFailure = false
    let app = XCUIApplication(bundleIdentifier: "com.anonymous.example")
    app.launchArguments = ["-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
    app.launch()
    XCTAssertTrue(app.staticTexts["Use native controls to play and seek the 60-second test tone"].waitForExistence(timeout: 90))
    attach(app, "ready")
    return app
  }

  @MainActor
  private func timeline(_ app: XCUIApplication) -> XCUIElement {
    // AVKit also exposes a volume slider. Select the observed timeline ID.
    app.sliders.matching(NSPredicate(format: "identifier == %@", "Current position")).firstMatch
  }

  @MainActor
  private func elapsed(_ slider: XCUIElement) -> Int {
    guard slider.exists, let value = slider.value as? String,
      let first = value.split(separator: " ").first, let seconds = Int(first) else { return -1 }
    return seconds
  }

  @MainActor
  private func revealControls(_ app: XCUIApplication) {
    if !app.buttons.matching(identifier: "Play/Pause").firstMatch.exists {
      let surface = app.images["AudioOnlyIndicator"]
      XCTAssertTrue(surface.waitForExistence(timeout: 15), app.debugDescription)
      // The center is the actual play/pause hit target, even during fading.
      surface.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.15)).tap()
    }
  }

  @MainActor
  private func play(_ app: XCUIApplication) {
    revealControls(app)
    let transport = app.buttons.matching(identifier: "Play/Pause").firstMatch
    XCTAssertTrue(transport.waitForExistence(timeout: 10), app.debugDescription)
    if transport.label == "Play" { transport.tap() }
    XCTAssertEqual(transport.label, "Pause")
    XCTAssertTrue(timeline(app).exists)
    XCTAssertGreaterThanOrEqual(elapsed(timeline(app)), 0)
  }

  @MainActor
  private func attach(_ app: XCUIApplication, _ name: String) {
    let screenshot = XCTAttachment(screenshot: app.screenshot())
    screenshot.name = name
    screenshot.lifetime = .keepAlways
    add(screenshot)
    let tree = XCTAttachment(string: app.debugDescription)
    tree.name = name + "-accessibility"
    tree.lifetime = .keepAlways
    add(tree)
  }
}
