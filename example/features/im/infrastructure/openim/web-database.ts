interface DatabaseHost {
  close: () => void
  closeDB?: (...args: unknown[]) => Promise<unknown>
}

/** The pinned SDK 3.8.3-patch.15.1 registers closeDB, but its WASM invokes
 * the legacy global close name. Keep that SDK bridge bound to the database
 * for the page lifetime, including SDK-initiated logout. Native window controls
 * are unaffected. A missing database bridge must never fall back to Window.close.
 */
export function installWebDatabaseClose (browser: DatabaseHost) {
  browser.close = async (...args: unknown[]) => {
    if (typeof browser.closeDB !== 'function')
      throw new Error('OpenIM database close bridge is unavailable')
    return browser.closeDB(...args)
  }
}
