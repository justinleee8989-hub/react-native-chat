import AVFoundation
import CryptoKit
import Foundation
import LiveCommunicationKit
import LiveKitWebRTC
import PushKit
import UIKit
import XimSound

/**
 * A one-to-one call ringing on this iPhone while XIM is not in front, as the system's call banner
 * (LiveCommunicationKit, iOS 17.4+; docs/openim/IOS_CALLKIT_DESIGN_2026-12-23.md): at the top of
 * the screen, locked or not, with answer and decline. The server sends its ringing, and its end,
 * as VoIP pushes to the PushKit token the app registered; each is reported here at once, before
 * the app's JavaScript may have started: iOS ends an app that does not, and stops its VoIP pushes
 * after that. What the user does goes to the JavaScript (`emit`), which answers or declines the
 * call with the server.
 *
 * Off (`enabled` false: signed out) a VoIP push still has to be reported: it is, and ended at once,
 * so nothing rings.
 *
 * Main thread only: PushKit and the module call it there, and LiveCommunicationKit's delegate
 * runs on the main queue (its default).
 */
@available(iOS 17.4, *)
final class CallCenter: NSObject, PKPushRegistryDelegate, ConversationManagerDelegate {
  static let shared = CallCenter()
  private static let enabledKey = "xim.callkit.enabled"
  private static let namesFile = "xim-call-names.json"

  /** Set while the JavaScript listens; until then events wait in `pending`. */
  var onEvent: (([String: Any]) -> Void)? {
    didSet { if let onEvent { pending.forEach(onEvent); pending.removeAll() } }
  }
  var onToken: ((String) -> Void)?
  private(set) var token = ""

  private var registry: PKPushRegistry?
  private var pending: [[String: Any]] = []
  private struct Call { let room: String; var answered: Bool }
  private var calls: [UUID: Call] = [:]
  /** Each call's report to the system, while it may still be under way: an end waits for it. */
  private var reports: [UUID: Task<Void, Never>] = [:]
  private lazy var manager: ConversationManager = {
    let icon = Bundle(for: CallCenter.self).url(forResource: "XimCallKit", withExtension: "bundle")
      .flatMap(Bundle.init(url:))?.url(forResource: "xim-call-icon", withExtension: "png")
      .flatMap { try? Data(contentsOf: $0) }
    let configuration = ConversationManager.Configuration(
      // Bundled as the call notification's sound (plugins/withIosPushNotifications.cjs).
      ringtoneName: "xim_ring.caf",
      iconTemplateImageData: icon,
      maximumConversationGroups: 1,
      maximumConversationsPerConversationGroup: 1,
      // As WeChat: a call is in XIM's own history, not the Phone app's.
      includesConversationInRecents: false,
      supportsVideo: false,
      supportedHandleTypes: [.generic])
    let manager = ConversationManager(configuration: configuration)
    manager.delegate = self
    return manager
  }()

  var enabled: Bool { UserDefaults.standard.bool(forKey: Self.enabledKey) }

  /** At launch: PushKit is registered before a VoIP push that started the app is handed over. */
  func start() {
    if enabled { register() }
  }

  func enable() {
    UserDefaults.standard.set(true, forKey: Self.enabledKey)
    register()
    if !token.isEmpty { onToken?(token) }
  }

  func disable() {
    UserDefaults.standard.set(false, forKey: Self.enabledKey)
    registry?.desiredPushTypes = []
    registry = nil
    token = ""
    for uuid in calls.keys { end(uuid, reason: .remoteEnded) }
    calls.removeAll()
  }

  private func register() {
    guard registry == nil else { return }
    let registry = PKPushRegistry(queue: .main)
    registry.delegate = self
    registry.desiredPushTypes = [.voIP]
    self.registry = registry
  }

  /** The call's ID in the system: the same for its room every time (its ringing and its end). */
  static func uuid(_ room: String) -> UUID {
    var bytes = Array(SHA256.hash(data: Data(room.utf8)).prefix(16))
    bytes[6] = (bytes[6] & 0x0F) | 0x50
    bytes[8] = (bytes[8] & 0x3F) | 0x80
    return UUID(uuid: (bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5], bytes[6], bytes[7],
                       bytes[8], bytes[9], bytes[10], bytes[11], bytes[12], bytes[13], bytes[14], bytes[15]))
  }

  // MARK: Names

  private static var namesURL: URL? {
    FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first?.appendingPathComponent(namesFile)
  }

  /**
   * The names the call banner shows, by user ID, kept on the device only. Readable once the iPhone
   * has been unlocked after it started, as a call comes in while it is locked.
   */
  func setNames(_ names: [String: String]) {
    guard let url = Self.namesURL, let data = try? JSONSerialization.data(withJSONObject: names) else { return }
    try? FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
    try? data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
  }

  private func name(_ userID: String) -> String? {
    guard !userID.isEmpty, let url = Self.namesURL, let data = try? Data(contentsOf: url),
          let names = try? JSONSerialization.jsonObject(with: data) as? [String: String] else { return nil }
    return names[userID]
  }

  // MARK: PushKit

  func pushRegistry(_ registry: PKPushRegistry, didUpdate credentials: PKPushCredentials, for type: PKPushType) {
    token = credentials.token.map { String(format: "%02x", $0) }.joined()
    onToken?(token)
  }

  func pushRegistry(_ registry: PKPushRegistry, didInvalidatePushTokenFor type: PKPushType) {
    token = ""
    onToken?("")
  }

  func pushRegistry(_ registry: PKPushRegistry, didReceiveIncomingPushWith payload: PKPushPayload,
                    for type: PKPushType, completion: @escaping () -> Void) {
    var ex: [String: Any] = [:]
    if let raw = payload.dictionaryPayload["ex"] as? String, let data = raw.data(using: .utf8),
       let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
      ex = object
    }
    let room = ex["room"] as? String ?? ""
    let uuid = Self.uuid(room)
    switch ex["kind"] as? String {
    case "call" where !room.isEmpty && enabled && calls[uuid] == nil
      && UIApplication.shared.applicationState != .active:
      ring(uuid, room: room, caller: ex["caller"] as? String ?? "", completion: completion)
    case "callEnded" where calls[uuid] != nil:
      // Ringing here: it stops, as the server says it ended. Answered here: it goes on (the
      // server says so to this device too, as it does not know which one answered).
      if calls[uuid]?.answered == false {
        calls[uuid] = nil
        end(uuid, reason: Self.reason(ex["outcome"] as? String))
        emit(["type": "endedRemotely", "room": room])
      }
      completion()
    default:
      // Every VoIP push has to be reported as a call: one with nothing to ring ends at once.
      reportAndEnd(completion: completion)
    }
  }

  private func incoming(_ caller: String) -> Conversation.Update {
    let name = name(caller) ?? Bundle.main.localizedString(forKey: "XIM_CALL_UNKNOWN_CALLER", value: "XIM", table: nil)
    // The banner shows the handle's value, not its display name: both are the name.
    let handle = Handle(type: .generic, value: name, displayName: name)
    return Conversation.Update(members: [handle], capabilities: [])
  }

  private func ring(_ uuid: UUID, room: String, caller: String, completion: @escaping () -> Void) {
    calls[uuid] = Call(room: room, answered: false)
    let update = incoming(caller)
    reports[uuid] = Task { @MainActor in
      do {
        try await manager.reportNewIncomingConversation(uuid: uuid, update: update)
        emit(["type": "incoming", "room": room])
      } catch {
        calls[uuid] = nil
        reports[uuid] = nil
      }
      completion()
    }
  }

  private func reportAndEnd(completion: @escaping () -> Void) {
    let uuid = UUID()
    let update = incoming("")
    reports[uuid] = Task { @MainActor in
      try? await manager.reportNewIncomingConversation(uuid: uuid, update: update)
      completion()
    }
    end(uuid, reason: .remoteEnded)
  }

  /**
   * Ends the call `uuid` in the system, once its report there is done: an end that came first
   * (the app, a callEnded push, signing out) found nothing to end, and the call rang on. Listed a
   * moment after its report, it is looked for again for up to two seconds.
   */
  private func end(_ uuid: UUID, reason: Conversation.EndedReason) {
    let report = reports.removeValue(forKey: uuid)
    Task { @MainActor in
      await report?.value
      for attempt in 0...10 {
        if let conversation = manager.conversations.first(where: { $0.uuid == uuid }) {
          manager.reportConversationEvent(.conversationEnded(Date(), reason), for: conversation)
          return
        }
        if attempt < 10 { try? await Task.sleep(nanoseconds: 200_000_000) }
      }
    }
  }

  private static func reason(_ outcome: String?) -> Conversation.EndedReason {
    switch outcome {
    case "answered": return .joinedElsewhere
    case "declined": return .declinedElsewhere
    case "failed": return .failed
    case "missed": return .unanswered
    default: return .remoteEnded
    }
  }

  // MARK: From the app

  /** The call in `room` ended as the app saw it (`outcome` as in a callEnded push). */
  func reportEnded(_ room: String, outcome: String) {
    let uuid = Self.uuid(room)
    guard calls.removeValue(forKey: uuid) != nil else { return }
    end(uuid, reason: Self.reason(outcome))
  }

  /** The app's microphone button: the system's mute follows it, for a call in the call banner. */
  func setMuted(_ room: String, muted: Bool) {
    let uuid = Self.uuid(room)
    guard calls[uuid] != nil else { return }
    Task { @MainActor in try? await manager.perform([MuteConversationAction(conversationUUID: uuid, isMuted: muted)]) }
  }

  private func emit(_ event: [String: Any]) {
    if let onEvent { onEvent(event) } else { pending.append(event) }
  }

  // MARK: LiveCommunicationKit

  func conversationManager(_ manager: ConversationManager, conversationChanged conversation: Conversation) {}

  func conversationManagerDidBegin(_ manager: ConversationManager) {}

  func conversationManagerDidReset(_ manager: ConversationManager) {
    let rooms = calls.values.map(\.room)
    calls.removeAll()
    reports.removeAll()
    rooms.forEach { emit(["type": "hangUp", "room": $0]) }
  }

  func conversationManager(_ manager: ConversationManager, perform action: ConversationAction) {
    switch action {
    case let action as JoinConversationAction:
      guard var call = calls[action.conversationUUID] else { return action.fail() }
      call.answered = true
      calls[action.conversationUUID] = call
      // The call's audio, before the system turns the session on (didActivate).
      CallAudioSession.configure(.playAndRecord, mode: .voiceChat, options: [.allowBluetoothHFP, .allowBluetoothA2DP])
      emit(["type": "answer", "room": call.room])
      action.fulfill(dateConnected: Date())
    case let action as EndConversationAction:
      reports[action.conversationUUID] = nil
      if let call = calls.removeValue(forKey: action.conversationUUID) {
        emit(["type": call.answered ? "hangUp" : "decline", "room": call.room])
      }
      action.fulfill(dateEnded: Date())
    case let action as MuteConversationAction:
      // The system's mute button, or the app's own (setMuted). Taken: the system then mutes the
      // app's input itself. Refused, the system and the audio engine set the mute back and forth
      // without end, the button flashing. The call page follows it.
      if let call = calls[action.conversationUUID] {
        emit(["type": "mute", "room": call.room, "muted": action.isMuted])
      }
      action.fulfill()
    default:
      action.fail()
    }
  }

  func conversationManager(_ manager: ConversationManager, timedOutPerforming action: ConversationAction) {}

  func conversationManager(_ manager: ConversationManager, didActivate audioSession: AVAudioSession) {
    LKRTCAudioSession.sharedInstance().audioSessionDidActivate(audioSession)
  }

  func conversationManager(_ manager: ConversationManager, didDeactivate audioSession: AVAudioSession) {
    LKRTCAudioSession.sharedInstance().audioSessionDidDeactivate(audioSession)
  }
}
