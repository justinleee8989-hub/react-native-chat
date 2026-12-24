import type { MediaPreferences } from './server-controller'

/**
 * The media a call starts with on a phone: at the ear, as a phone call (iOS, Android). The web and
 * the desktop have no receiver: there the same button turns the call's sound on and off, and it
 * starts on (default-media.web.ts). Platform files, not Platform.OS: the store reads this, and its
 * tests run without React Native.
 */
export const DEFAULT_MEDIA: MediaPreferences = { microphone: true, camera: false, speaker: false }
