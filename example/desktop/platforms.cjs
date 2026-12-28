/**
 * Where the desktop app runs: safeStorage keeps the device keys under the Keychain on macOS and
 * DPAPI on Windows. Another system needs its own secure storage before it goes on this list. The
 * shell, the key vault and the updater (handed it by desktop-updates/main.cjs) all go by it.
 */
const supportedPlatforms = new Set(['darwin', 'win32'])

module.exports = { supportedPlatforms }
