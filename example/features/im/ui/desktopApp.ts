/**
 * Whether the web build runs in the desktop app's own window (its Electron shell adds
 * `XIM-Desktop/<version>` to the user agent). There the product fills the window instead of
 * standing in a frame on a stage as it does in a browser tab.
 */
export const isDesktopApp = typeof navigator !== 'undefined' && /\bXIM-Desktop\//.test(navigator.userAgent ?? '')
