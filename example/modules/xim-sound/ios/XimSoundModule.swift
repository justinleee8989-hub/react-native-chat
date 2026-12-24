import ExpoModulesCore

public final class XimSoundModule: Module {
  public func definition() -> ModuleDefinition {
    Name("XimSound")
    AsyncFunction("play") { (name: String, uri: String, loop: Bool) in
      guard let url = URL(string: uri), url.isFileURL else { return }
      SoundPlayer.shared.play(name, url: url, loop: loop)
    }.runOnQueue(.main)
    AsyncFunction("stop") { (name: String) in
      SoundPlayer.shared.stop(name)
    }.runOnQueue(.main)
  }
}
