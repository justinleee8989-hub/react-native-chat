import { isDesktopApp } from '../../../shared/desktop-app.ts'
import { ProductError } from '../../../shared/product-error.ts'
import type { KeysPort } from '../group-keys/keys-port.ts'
import { keyMethods } from './keys-worker.ts'

/**
 * The page side of the desktop key vault (desktop/e2ee/preload.cjs `ximKeyVault`, served by
 * desktop/e2ee/vault-host.cjs and the vault process). In the desktop app every key operation and
 * every sealed record goes through it: the page never holds a root key, the account secrets, the
 * signing seed or the recovery code, only handles (DESKTOP_KEY_ISOLATION_DESIGN_2026-12-28.md).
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
    if (error instanceof Error && error.message === 'Declined')
      throw new ProductError('e2ee.vaultDeclined')
    if (error instanceof Error && error.message === 'Keyring')
      throw new ProductError('e2ee.keyringUnavailable')
    throw error
  }
}

/** A KeysPort whose every call runs in the vault. */
export function vaultKeys (bridge: VaultBridge): KeysPort {
  const methods = [...keyMethods, 'revealRecoveryCode'] as const
  return Object.fromEntries(methods.map(method => [method, (...args: unknown[]) => callVault(bridge, `keys.${method}`, args)])) as unknown as KeysPort
}
