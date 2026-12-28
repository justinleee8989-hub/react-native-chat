import { sameBytes } from '../../../e2ee/binary.ts'
import { groupKeyCommitment } from '../group-keys/commitment.ts'
import type { Sha256 } from '../group-keys/commitment.ts'
import type { keyMethods, vaultOnlyMethods } from '../group-keys/keys-port.ts'
import type { Accounts } from './accounts.ts'
import { declined } from './errors.ts'
import type { Groups } from './groups.ts'
import type { Handles } from './handles.ts'
import { bytesOf, invalid, text } from './values.ts'
import type { VaultHost } from './vault.ts'

/** A `keys.<method>` request's method: vault.call lets no other name through. */
export type KeyMethod = (typeof keyMethods | typeof vaultOnlyMethods)[number]

/**
 * The page's KeysPort calls (`keys.<method>`), run on the vault's secrets: handles come in for
 * them and go out in their place, and what would hand the account to someone else asks the user.
 */
export function createKeyCalls (host: Pick<VaultHost, 'keys' | 'confirm'>, handles: Handles, groups: Groups, accounts: Accounts, sha256: Sha256) {
  const { keys } = host
  const { handle, codeHandle, isHandle, resolve, resolveCode, secretOf, pair, pairedWith, pairedCode } = handles
  const confirmed = async (request: Parameters<VaultHost['confirm']>[0]) => {
    if (!await host.confirm(request))
      throw new Error(declined)
  }

  return async (name: KeyMethod, args: unknown[]): Promise<unknown> => {
    switch (name) {
      case 'generateSecret':
        return handle(await keys.generateSecret())
      case 'newAccount': {
        const created = await keys.newAccount(text(args[0]), args[1] as number)
        pair(created.secrets, created.recoveryCode)
        return { recoveryCode: codeHandle(created.recoveryCode), secrets: handle(created.secrets), sealed: created.sealed }
      }
      case 'openSecrets': {
        const code = text(resolveCode(args[1]), 1024)
        const secrets = await keys.openSecrets(text(args[0]), code, bytesOf(args[2]))
        pair(secrets, code)
        return handle(secrets)
      }
      case 'rotateAek': {
        const previous = secretOf(args[0])
        const rotated = await keys.rotateAek(previous)
        const code = pairedWith(previous)
        if (code !== undefined)
          pair(rotated, code)
        return handle(rotated)
      }
      case 'sealSecrets': {
        const secrets = secretOf(args[2])
        return keys.sealSecrets(text(args[0]), pairedCode(secrets, args[1]), secrets)
      }
      case 'unwrapGroupKey': {
        const conversationID = text(args[1], 256)
        const key = await keys.unwrapGroupKey(secretOf(args[0]), conversationID, args[2] as number, text(args[3]), args[4] as number, bytesOf(args[5], 64 * 1024))
        groups.bind(key, conversationID)
        return handle(key)
      }
      case 'wrapGroupKey': {
        // A held key only to this account's own key (resharing after an AEK rotation), under its own
        // conversation; copies for others are made by groups.create / groups.share.
        const recipient = bytesOf(args[0], 32)
        const conversationID = text(args[1], 256)
        if (!isHandle(args[5]))
          return keys.wrapGroupKey(recipient, conversationID, args[2] as number, text(args[3]), args[4] as number, bytesOf(args[5], 32))
        const key = groups.heldFor(args[5], conversationID)
        if (!await groups.isOwnKey(recipient))
          invalid()
        return keys.wrapGroupKey(recipient, conversationID, args[2] as number, text(args[3]), args[4] as number, key)
      }
      case 'groupKeyCommitment':
        return groupKeyCommitment(sha256, isHandle(args[0]) ? resolve(args[0]) as Uint8Array : bytesOf(args[0], 32))
      case 'encryptMessage':
      case 'decryptMessage':
      case 'callKey': {
        const method = keys[name] as (...values: unknown[]) => Promise<unknown>
        return method(...args.map(value => resolve(value)))
      }
      case 'pairingBegin': {
        const begun = await keys.pairingBegin(args[0] as never, text(args[1]), secretOf(args[2]), args[3] as number)
        return { ...begun, pairingSecret: handle(begun.pairingSecret) }
      }
      case 'pairingFinish': {
        const finished = await keys.pairingFinish(args[0] as never, text(args[1], 64 * 1024), secretOf(args[2]), bytesOf(args[3]))
        pair(finished.secrets, finished.recoveryCode)
        return { ...finished, secrets: handle(finished.secrets), recoveryCode: codeHandle(finished.recoveryCode) }
      }
      case 'pairingApprove': {
        const summary = await keys.pairingInspect(args[0] as never, text(args[1], 64 * 1024))
        await confirmed({ kind: 'pairing', device: summary.device })
        return keys.pairingApprove(args[0] as never, text(args[1], 64 * 1024), text(args[2]), secretOf(args[3]), text(resolveCode(args[4]), 1024))
      }
      case 'signSessionApproval': {
        await confirmed({ kind: 'signIn' })
        return keys.signSessionApproval(secretOf(args[0]), text(args[1]), text(args[2]), bytesOf(args[3], 64))
      }
      case 'signDeviceRevocation': {
        const secret = secretOf(args[0])
        const device = text(args[2])
        // Revoking itself (signing out) asks nothing; another device is the user's to remove.
        if (accounts.accountWith(secret)?.deviceID !== device)
          await confirmed({ kind: 'revokeDevice', device })
        return keys.signDeviceRevocation(secret, text(args[1]), device, args[3] as number)
      }
      case 'certifyDevice': {
        // Only this device's own key, as its account record holds it: anything else would let the
        // page certify a stranger's device into the account.
        const secret = secretOf(args[0])
        const record = accounts.accountWith(secret)
        const device = text(args[2])
        const dskPublic = bytesOf(args[3], 32)
        const encryptionPublic = bytesOf(args[4], 32)
        if (!record || record.deviceID !== device || !sameBytes(encryptionPublic, record.encryptionPublic)
          || !sameBytes(dskPublic, await keys.signingPublic(record.signingSeed)))
          invalid()
        return keys.certifyDevice(secret, text(args[1]), device, dskPublic, encryptionPublic, args[5] as number)
      }
      case 'revealRecoveryCode': {
        const code = resolveCode(args[0])
        if (typeof code !== 'string' || code === args[0])
          invalid()
        await confirmed({ kind: 'recoveryCode' })
        return code
      }
      default: {
        const method = keys[name] as (...values: unknown[]) => Promise<unknown>
        return method(...args.map(value => resolveCode(resolve(value))))
      }
    }
  }
}
