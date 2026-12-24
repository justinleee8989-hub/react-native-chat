import { createAudioPlayer } from 'expo-audio'
import { soundSources, type SoundName } from './sound-sources'

export type { SoundName } from './sound-sources'

// Created on first use: Expo's web player needs a document, never there during SSR.
const players = new Map<SoundName, ReturnType<typeof createAudioPlayer>>()

/** The app's sounds through expo-audio: Android and the web (iOS: sound.ios.ts). */
export function playSound (name: SoundName, loop = false) {
  let player = players.get(name)
  if (loop && player?.playing)
    return
  if (!player) {
    player = createAudioPlayer(soundSources[name])
    players.set(name, player)
  }
  player.loop = loop
  const started = player
  void started.seekTo(0).then(() => started.play()).catch(() => {})
}

export function stopSound (name: SoundName) {
  players.get(name)?.pause()
}
