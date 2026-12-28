import type { PairingOperations } from '../../../e2ee/pairing-lifecycle.ts'
import { formatPairingQR, pairingEnvelope, parsePairingQR } from '../../../e2ee/pairing-wire.ts'
import { ProductError } from '../../../shared/product-error.ts'
import { requestE2EE, encodeBytes, type E2EETransport } from '../api-transport.ts'
import type { AccountKeys, StoredAccount } from './account-keys.ts'
import type { KeysPort } from './keys-port.ts'

const lifetime = 5 * 60 * 1000

interface Options {
  auth: E2EETransport
  keys: KeysPort
  accountKeys: () => Promise<AccountKeys>
  /** The ID this device will register under. */
  deviceID: string
  now?: () => number
  /** After the account secrets arrive: fetch every group key copy. */
  onPaired?: (account: StoredAccount) => Promise<void>
}

/** Pairing on group keys (design §6.2): the trusted device seals the account secrets, the
 * recovery code and a certificate for the new device to the request's one-time key. */
export function createGroupKeyPairing ({ auth, keys, accountKeys, deviceID, now = () => Date.now(), onPaired }: Options) {
  const server = auth.baseURL.replace(/\/+$/, '')
  const userID = auth.session.userID
  const scope = () => ({ server, user: userID, now: now() })
  const check = () => {
    if (!auth.current())
      throw new Error('The signed-in account changed')
  }
  let pending: { request: string, secret: Uint8Array, signingSeed: Uint8Array } | undefined
  const forget = () => {
    pending?.secret.fill(0)
    pending?.signingSeed.fill(0)
    pending = undefined
  }

  /** The new device's side, driven by createPairingLifecycle. */
  const receiver: PairingOperations = {
    async begin () {
      check()
      if ((await (await accountKeys()).read())?.phase === 'active')
        throw new Error('The encryption device is already enrolled')
      forget()
      const signingSeed = await keys.generateSecret()
      const begun = await keys.pairingBegin(scope(), deviceID, signingSeed, lifetime)
      pending = { request: begun.request, secret: begun.pairingSecret, signingSeed }
      const code = formatPairingQR(begun.request, userID, server)
      if (code.deviceID !== deviceID || code.requestID !== begun.requestID)
        throw new Error('Encryption pairing device changed')
      return { qr: code.qr, request: new TextEncoder().encode(begun.request).buffer as ArrayBuffer, requestID: begun.requestID, deviceID, expiresAt: begun.expiresAt }
    },
    async cancel () {
      forget()
    },
    async finish (response) {
      check()
      const held = pending
      if (!held)
        throw new ProductError('e2ee.pairExpired')
      const envelope = new Uint8Array(response.envelope)
      if (envelope.length < 9 || new DataView(envelope.buffer, envelope.byteOffset, 8).getBigUint64(0) !== BigInt(response.keyVersion))
        throw new Error('Invalid encryption pairing response')
      const finished = await keys.pairingFinish(scope(), held.request, held.secret, envelope.subarray(8))
      check()
      const account = await (await accountKeys()).paired({
        deviceID, secrets: finished.secrets, recoveryCode: finished.recoveryCode, signingSeed: held.signingSeed.slice(),
        encryptionPublic: await keys.publicKey(held.secret), certificate: finished.certificate, issuedAt: finished.issuedAt,
      })
      forget()
      await onPaired?.(account)
    },
    async resume () {
      return (await (await accountKeys()).read())?.phase === 'active'
    },
  }

  return {
    receiver,
    /** The trusted device's side: approve a scanned or revealed request. */
    async approve (qr: string, foreground: () => boolean = () => true) {
      check()
      const target = parsePairingQR(qr, userID, server, now())
      const account = await (await accountKeys()).read()
      if (account?.phase !== 'active')
        throw new ProductError('e2ee.deviceSetupRequired')
      if (target.deviceID === account.deviceID)
        throw new Error('Cannot pair this device with itself')
      const summary = await keys.pairingInspect(scope(), target.request)
      if (summary.device !== target.deviceID || summary.requestID !== target.requestID)
        throw new Error('Invalid encryption pairing request')
      const view = await keys.accountPublic(account.secrets)
      const keyVersion = view.aeks[view.aeks.length - 1]?.version
      if (!keyVersion)
        throw new Error('The account has no encryption key')
      if (!foreground())
        throw new ProductError('session.signInFirst')
      const approval = await keys.pairingApprove(scope(), target.request, account.deviceID, account.secrets, account.recoveryCode)
      check()
      const envelope = pairingEnvelope(keyVersion, approval.response)
      approval.response.fill(0)
      try {
        await requestE2EE(auth, 'device/pair', {
          deviceID: account.deviceID, recipientDeviceID: summary.device, requestID: summary.requestID,
          envelope: encodeBytes(envelope.buffer), keyVersion,
        })
      } finally {
        envelope.fill(0)
      }
    },
    dispose: forget,
  }
}
