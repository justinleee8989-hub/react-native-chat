import { Asset } from 'expo-asset'
import XimSound from '../../../modules/xim-sound'
import { soundSources, type SoundName } from './sound-sources'

export type { SoundName } from './sound-sources'

// On iOS the sounds play natively (modules/xim-sound), holding the audio session the way a call
// does: expo-audio turned it off by itself just after the ringing stopped, under the call that had
// just started (docs/openim/IOS_CALLKIT_DESIGN_2026-12-23.md, 问题 B).

const files = new Map<SoundName, Promise<string>>()
function file (name: SoundName) {
  let uri = files.get(name)
  if (!uri) {
    uri = Asset.fromModule(soundSources[name]).downloadAsync().then(asset => asset.localUri ?? asset.uri)
    uri.catch(() => files.delete(name))
    files.set(name, uri)
  }
  return uri
}

// Each start or stop of a sound: a start whose file comes after a later stop does not play.
const turns = new Map<SoundName, number>()
function turn (name: SoundName) {
  const next = (turns.get(name) ?? 0) + 1
  turns.set(name, next)
  return next
}

export function playSound (name: SoundName, loop = false) {
  const mine = turn(name)
  void file(name)
    .then(uri => turns.get(name) === mine ? XimSound?.play(name, uri, loop) : undefined)
    .catch(() => {})
}

export function stopSound (name: SoundName) {
  turn(name)
  void XimSound?.stop(name).catch(() => {})
}
