import Constants from 'expo-constants'

// The product's name, as the texts write it; the dev client's manifest may name the project instead.
export const appName = 'XIM'

/**
 * The build's version (app.json `version`): the About page, feedback, and the upgrade check.
 * Empty if the manifest carries no app config. An OTA update cannot change it: the runtime
 * fingerprint covers the version (fingerprint.config.js), so updates made after a version bump
 * only reach builds of that version.
 */
export const appVersion = Constants.expoConfig?.version ?? ''
