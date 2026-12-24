import type { MediaPreferences } from './server-controller'

/** The media a call starts with on the web and the desktop: no receiver, so on the speaker (default-media.ts). */
export const DEFAULT_MEDIA: MediaPreferences = { microphone: true, camera: false, speaker: true }
