import AVFoundation
import LiveKitWebRTC

/**
 * The app's one audio session, always set through WebRTC's wrapper: WebRTC counts who holds the
 * session active and keeps its own state of it, and a change made around it (AVAudioSession
 * directly) left it out of step: the call came up with no microphone, or on the loudspeaker
 * (docs/openim/IOS_CALLKIT_DESIGN_2026-12-23.md, 问题 B). Main thread only, as WebRTC sets it there.
 */
public enum CallAudioSession {
  /** Sets what the session is for: a call before the system turns it on, a sound before it plays. */
  public static func configure(_ category: AVAudioSession.Category, mode: AVAudioSession.Mode,
                               options: AVAudioSession.CategoryOptions = []) {
    dispatchPrecondition(condition: .onQueue(.main))
    locked { try? $0.setCategory(category, mode: mode, options: options) }
  }

  /** Whether some holder (a call, a sound) has the session on. */
  public static var isActive: Bool { LKRTCAudioSession.sharedInstance().isActive }

  /** One more holder: turns the session on for the first. Throws when it is not to be had. */
  public static func hold() throws {
    dispatchPrecondition(condition: .onQueue(.main))
    try locked { try $0.setActive(true) }
  }

  /** One holder fewer: turns the session off after the last. */
  public static func release() {
    dispatchPrecondition(condition: .onQueue(.main))
    locked { try? $0.setActive(false) }
  }

  private static func locked<T>(_ body: (LKRTCAudioSession) throws -> T) rethrows -> T {
    let session = LKRTCAudioSession.sharedInstance()
    session.lockForConfiguration()
    defer { session.unlockForConfiguration() }
    return try body(session)
  }
}
