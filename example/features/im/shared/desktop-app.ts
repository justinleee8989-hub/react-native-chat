/** The desktop app's own version as its Electron shell writes it in the user agent (`XIM-Desktop/<version>`). */
export function desktopVersionIn (userAgent: string | undefined) {
  return /\bXIM-Desktop\/(\S+)/.exec(userAgent ?? '')?.[1]
}

/**
 * The desktop app's version, which its self-update changes; the web build inside keeps the
 * version it was built with. Undefined outside the desktop app.
 */
export const desktopAppVersion = typeof navigator !== 'undefined' ? desktopVersionIn(navigator.userAgent) : undefined

/**
 * Whether the web build runs in the desktop app's own window. There the product fills the window
 * instead of standing in a frame on a stage as it does in a browser tab.
 */
export const isDesktopApp = desktopAppVersion !== undefined

/** The desktop app's platform in the server's version table: 'windows' or 'mac'. */
export type DesktopPlatform = 'mac' | 'windows'

export function desktopPlatformIn (userAgent: string | undefined): DesktopPlatform {
  return /\bWindows NT\b/.test(userAgent ?? '') ? 'windows' : 'mac'
}

/** Which download the "new version" prompt offers when the desktop app cannot update itself. */
export const desktopPlatform = desktopPlatformIn(typeof navigator !== 'undefined' ? navigator.userAgent : undefined)
