import AVKit
import ExpoModulesCore

final class ProtectedMediaView: ExpoView {
  let onRead = EventDispatcher()
  let onCancel = EventDispatcher()
  let onFailure = EventDispatcher()
  let onStatus = EventDispatcher()
  let onClose = EventDispatcher()
  private let controller = AVPlayerViewController()
  private var loader: ProtectedMediaLoader?
  private var lease: String?
  private var observation: NSKeyValueObservation?
  private var background: NSObjectProtocol?
  private var timeObserver: Any?
  private var rateObservation: NSKeyValueObservation?
  private var ended: NSObjectProtocol?
  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    clipsToBounds = true
    controller.showsPlaybackControls = true
    controller.allowsPictureInPicturePlayback = false
    controller.player = nil
    addSubview(controller.view)
    background = NotificationCenter.default.addObserver(forName: UIApplication.willResignActiveNotification, object: nil, queue: .main) { [weak self] _ in self?.closeByItself() }
  }
  override func layoutSubviews() { super.layoutSubviews(); controller.view.frame = bounds }
  override func didMoveToWindow() {
    super.didMoveToWindow()
    if window == nil {
      closeByItself()
      detachController()
      return
    }
    if controller.view.superview !== self {
      addSubview(controller.view)
      controller.view.frame = bounds
    }
    // Precompiled Expo does not expose React's UIView category here. Keep the
    // same containing-controller boundary through UIKit's responder chain.
    guard let parent = containingViewController(),
      !(parent is UINavigationController), !(parent is UITabBarController),
      parent.viewIfLoaded.map({ isDescendant(of: $0) }) == true else { return }
    if controller.parent !== parent {
      detachController()
      parent.addChild(controller)
      addSubview(controller.view)
      controller.view.frame = bounds
      controller.didMove(toParent: parent)
    }
  }
  private func containingViewController() -> UIViewController? {
    var responder: UIResponder? = next
    while let current = responder {
      if let parent = current as? UIViewController { return parent }
      responder = current.next
    }
    return nil
  }
  private func detachController() {
    guard controller.parent != nil else { return }
    controller.willMove(toParent: nil)
    controller.view.removeFromSuperview()
    controller.removeFromParent()
  }
  func configure(_ source: ProtectedMediaSource?) {
    close()
    guard let source else { return }
    guard source.lease.range(of: "^[a-f0-9]{32}$", options: .regularExpression) != nil,
      source.size.isFinite, source.size.rounded() == source.size, source.size > 0, source.size <= 9007199254740991,
      source.mime.hasPrefix("video/") || source.mime.hasPrefix("audio/") else { onFailure([:]); return }
    let token = source.lease
    lease = token
    let transport = ProtectedMediaLoader(size: Int64(source.size), mime: source.mime, emit: { [weak self] id, start, length in
      guard let self, self.lease == token else { return }
      self.onRead(["lease": token, "request": id, "start": Double(start), "length": length])
    }, cancelled: { [weak self] id in self?.onCancel(["lease": token, "request": id]) },
       failed: { [weak self] in self?.fail(token) })
    loader = transport
    let asset = AVURLAsset(url: URL(string: "xim-e2ee://" + token)!)
    asset.resourceLoader.setDelegate(transport, queue: .main)
    let item = AVPlayerItem(asset: asset)
    item.preferredForwardBufferDuration = 1
    observation = item.observe(\.status, options: [.new]) { [weak self] item, _ in
      if item.status == .failed { DispatchQueue.main.async { self?.fail(token) } }
    }
    let player = AVPlayer(playerItem: item)
    player.allowsExternalPlayback = false
    controller.player = player
    // Playing, position and length for a caller that draws its own controls (a voice note).
    timeObserver = player.addPeriodicTimeObserver(forInterval: CMTime(value: 1, timescale: 4), queue: .main) { [weak self] _ in self?.report(token) }
    rateObservation = player.observe(\.timeControlStatus, options: [.new]) { [weak self] _, _ in DispatchQueue.main.async { self?.report(token) } }
    ended = NotificationCenter.default.addObserver(forName: .AVPlayerItemDidPlayToEndTime, object: item, queue: .main) { [weak self] _ in
      guard let self, self.lease == token else { return }
      self.controller.player?.pause()
      self.controller.player?.seek(to: .zero)
      self.report(token)
    }
    if source.autoPlay { player.play() }
  }
  func setControls(_ shown: Bool) { controller.showsPlaybackControls = shown }
  func play() { guard lease != nil else { return }; controller.player?.play() }
  func pause() { controller.player?.pause() }
  private func report(_ token: String) {
    guard lease == token, let player = controller.player else { return }
    let seconds = { (time: CMTime?) -> Double in
      guard let time, time.isNumeric else { return 0 }
      let value = time.seconds
      return value.isFinite && value > 0 ? value : 0
    }
    onStatus([
      "playing": player.timeControlStatus != .paused,
      "position": seconds(player.currentTime()),
      "duration": seconds(player.currentItem?.duration),
    ])
  }
  func respond(_ token: String, _ request: String, _ bytes: String?) {
    guard lease == token else { return }
    loader?.respond(request, bytes)
  }
  private func fail(_ token: String) { guard lease == token else { return }; close(); onFailure([:]) }
  /** Closed by the view itself (off screen, app inactive), which its owner must hear of: the
   * source it gave is spent, and the same one would not play again. */
  private func closeByItself() {
    guard lease != nil else { return }
    close()
    onClose([:])
  }
  func close() {
    lease = nil
    if let timeObserver { controller.player?.removeTimeObserver(timeObserver) }
    timeObserver = nil
    rateObservation?.invalidate(); rateObservation = nil
    if let ended { NotificationCenter.default.removeObserver(ended) }
    ended = nil
    controller.player?.pause()
    controller.player?.replaceCurrentItem(with: nil)
    controller.player = nil
    observation?.invalidate(); observation = nil
    loader?.close(); loader = nil
  }
  deinit {
    if let background { NotificationCenter.default.removeObserver(background) }
    if let ended { NotificationCenter.default.removeObserver(ended) }
    loader?.close()
  }
}
