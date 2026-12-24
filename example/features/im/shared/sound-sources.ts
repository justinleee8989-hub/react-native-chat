/** The app's own short sounds: the call's ringing and the message chime. */
export type SoundName = 'ringtone' | 'notice'

export const soundSources: Record<SoundName, number> = {
  ringtone: require('../../../assets/sounds/ringtone.wav'),
  notice: require('../../../assets/sounds/notice.wav'),
}
