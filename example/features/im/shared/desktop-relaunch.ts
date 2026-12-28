import { isDesktopApp } from './desktop-app'

/**
 * Restarts the desktop app after the system keyring failed (a declined or stuck macOS Keychain
 * prompt). Electron keeps that failure for the rest of the process, so trying again in the page
 * cannot work; desktop/e2ee/vault-host.cjs allows this only after such a failure. False outside the
 * desktop app, where trying again in the page is the way.
 */
export function relaunchDesktop (): boolean {
  const bridge = (globalThis as { ximKeyVault?: { version?: number, call?: (method: string, args: unknown[]) => Promise<unknown> } }).ximKeyVault
  if (!isDesktopApp || bridge?.version !== 1 || typeof bridge.call !== 'function')
    return false
  void bridge.call('relaunch', []).catch(() => {})
  return true
}
