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
