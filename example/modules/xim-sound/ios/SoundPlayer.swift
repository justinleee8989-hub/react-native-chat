import AVFoundation

/**
 * The app's own short sounds on iOS: the call's ringing and the message chime
 * (docs/openim/IOS_CALLKIT_DESIGN_2026-12-23.md, 问题 B).
 *
 * The iPhone has one audio session per app, and WebRTC counts who holds it active: it turns the
 * session on for the first holder and off after the last. A player that turned the session off by
 * itself (expo-audio does, 100 ms after a sound stops) turned it off under a call that had just
 * started, while WebRTC still counted it on, so it never came back: no microphone, the sound on the
 * loudspeaker. Each sound here holds the session through WebRTC's count instead, from its start to
 * its end, and gives it back the same way (CallAudioSession): a call holding it too keeps it on.
 * Main thread only (the module calls it there).
 */
final class SoundPlayer: NSObject, AVAudioPlayerDelegate {
  static let shared = SoundPlayer()

  private var players: [String: AVAudioPlayer] = [:]
  private var held: Set<String> = []
  private var observer: NSObjectProtocol?

  /**
   * Plays `name` from the file at `url`, once or over and over (`loop`). Already playing: a loop
   * goes on, a single sound starts again. With no call or other sound holding the session, the
   * sound sets its kind of session first: the ringing as the iPhone's ringer (other audio stops),
   * the chime mixed with other audio. Both keep quiet with the ring/silent switch on silent.
   */
  func play(_ name: String, url: URL, loop: Bool) {
    if let player = players[name], player.isPlaying, player.url == url {
      if !loop { player.currentTime = 0 }
      return
    }
    let player: AVAudioPlayer
    if let existing = players[name], existing.url == url {
      player = existing
    } else {
      guard let created = try? AVAudioPlayer(contentsOf: url) else { return }
      created.delegate = self
      player = created
      players[name] = created
    }
    hold(name, category: loop ? .soloAmbient : .ambient)
    player.numberOfLoops = loop ? -1 : 0
    player.currentTime = 0
    if !player.play() { release(name) }
  }

  func stop(_ name: String) {
    players[name]?.stop()
    release(name)
  }

  func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
    release(name(of: player))
  }

  func audioPlayerDecodeErrorDidOccur(_ player: AVAudioPlayer, error: Error?) {
    player.stop()
    release(name(of: player))
  }

  private func name(of player: AVAudioPlayer) -> String? {
    players.first { $0.value === player }?.key
  }

  private func hold(_ name: String, category: AVAudioSession.Category) {
    guard !held.contains(name) else { return }
    watchInterruptions()
    // A call (or a sound) holding the session keeps its own kind: the sound plays along with it.
    if held.isEmpty && !CallAudioSession.isActive {
      CallAudioSession.configure(category, mode: .default)
    }
    do {
      try CallAudioSession.hold()
      held.insert(name)
    } catch {
      // Not to be had now (another app's call): the player tries anyway, holding nothing.
    }
  }

  private func release(_ name: String?) {
    guard let name, held.remove(name) != nil else { return }
    CallAudioSession.release()
  }

  /** A phone call or an alarm stops the sounds, which then tell nothing: they are let go here. */
  private func watchInterruptions() {
    guard observer == nil else { return }
    observer = NotificationCenter.default.addObserver(
      forName: AVAudioSession.interruptionNotification, object: nil, queue: .main
    ) { [weak self] note in
      guard let self,
            let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
            AVAudioSession.InterruptionType(rawValue: raw) == .began else { return }
      for (name, player) in self.players where !player.isPlaying {
        self.release(name)
      }
    }
  }
}
