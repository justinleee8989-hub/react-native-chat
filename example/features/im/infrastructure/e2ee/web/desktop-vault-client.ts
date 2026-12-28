import { isDesktopApp } from '../../../shared/desktop-app.ts'
import { ProductError } from '../../../shared/product-error.ts'
import { E2EERequestError, type E2EETransport } from '../api-transport.ts'
import { declined, keyringUnavailable, requestFailureCode } from '../desktop-vault/errors.ts'
import type { VaultGroups } from '../group-keys/group-keys.ts'
import { keyMethods, vaultOnlyMethods, type KeysPort } from '../group-keys/keys-port.ts'

/**
 * The page side of the desktop key vault (desktop/e2ee/preload.cjs `ximKeyVault`, served by
 * desktop/e2ee/vault-host.cjs and the vault process). In the desktop app every key operation and
 * every sealed record goes through it: the page never holds a root key, the account secrets, the
 * signing seed, the recovery code or a group key, only handles (DESKTOP_KEY_ISOLATION_DESIGN_2026-12-28.md).
 */
interface VaultBridge {
  version: 1
  call: (method: string, args: unknown[]) => Promise<unknown>
}

/** The vault bridge in the desktop app, or undefined in a browser. Never falls back there. */
export function desktopVault (): VaultBridge | undefined {
  if (!isDesktopApp)
    return undefined
  const bridge = (globalThis as { ximKeyVault?: VaultBridge }).ximKeyVault
  if (bridge?.version !== 1 || typeof bridge.call !== 'function')
    throw new Error('The desktop key vault is unavailable')
  return bridge
}

/**
 * One vault request. The user turning down a system dialog, and the system keyring refusing or not
 * answering (a Keychain prompt declined or stuck, vault-host.cjs), become product errors.
 */
export async function callVault<T> (bridge: VaultBridge, method: string, args: unknown[]): Promise<T> {
  try {
    return await bridge.call(method, args) as T
  } catch (error) {
    if (!(error instanceof Error))
      throw error
    if (error.message === declined)
      throw new ProductError('e2ee.vaultDeclined')
    if (error.message === keyringUnavailable)
      throw new ProductError('e2ee.keyringUnavailable')
    // A chat server error the vault met on the page's behalf (groups.create / groups.share).
    const code = requestFailureCode(error.message)
    if (code !== undefined)
      throw new E2EERequestError(code)
    throw error
  }
}

/**
 * Restarts the desktop app after the system keyring failed (a declined or stuck macOS Keychain
 * prompt). Electron keeps that failure for the rest of the process, so trying again in the page
 * cannot work; desktop/e2ee/vault-host.cjs allows this only after such a failure. False outside the
 * desktop app, or without its vault, where trying again in the page is the way.
 */
export function relaunchDesktop (): boolean {
  let bridge: VaultBridge | undefined
  try {
    bridge = desktopVault()
  } catch {
    return false
  }
  if (!bridge)
    return false
  void callVault(bridge, 'relaunch', []).catch(() => {})
  return true
}

/** A KeysPort whose every call runs in the vault. */
export function vaultKeys (bridge: VaultBridge): KeysPort {
  const methods = [...keyMethods, ...vaultOnlyMethods]
  return Object.fromEntries(methods.map(method => [method, (...args: unknown[]) => callVault(bridge, `keys.${method}`, args)])) as unknown as KeysPort
}

/**
 * Group-key copies for others, made and sent by the vault (vault.ts `groups.create` /
 * `groups.share`) with this account's token: the page never holds them.
 */
export function vaultGroups (bridge: VaultBridge, auth: E2EETransport): VaultGroups {
  const token = () => {
    if (!auth.current() || !auth.session.chatToken)
      throw new Error('The signed-in account changed')
    return auth.session.chatToken
  }
  return {
    create: (conversationID, reason, version, members) =>
      callVault(bridge, 'groups.create', [auth.session.userID, token(), conversationID, reason, version, members]),
    async share (conversationID, members, versions) {
      await callVault(bridge, 'groups.share', [auth.session.userID, token(), conversationID, members, versions])
    },
  }
}
