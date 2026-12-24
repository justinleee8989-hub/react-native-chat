import { requireOptionalNativeModule } from 'expo'

/**
 * The app's own short sounds on iOS (`ios/SoundPlayer.swift`), from a local file (`file://`): they
 * hold the audio session the way a call does, so one ending never turns it off under a call.
 * Absent elsewhere (Android, the web), where expo-audio plays them.
 */
export type XimSound = {
  play (name: string, uri: string, loop: boolean): Promise<void>
  stop (name: string): Promise<void>
}

export default requireOptionalNativeModule<XimSound>('XimSound')
