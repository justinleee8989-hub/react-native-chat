import type { KeysPort } from './keys-port.ts'

type Bytes = Uint8Array
interface Freed { free: () => void }
/** The keys* functions of the wasm-bindgen module (src/web_keys.rs). */
export interface WasmKeys {
  keysGenerateKey: () => Bytes
  keysPublicKey: (secret: Bytes) => Bytes
  keysSigningPublic: (seed: Bytes) => Bytes
  keysSignSessionApproval: (signingSeed: Bytes, user: string, device: string, tokenHash: Bytes) => Bytes
  keysWrapGroupKey: (recipientPublic: Bytes, conversation: string, version: bigint, recipient: string, recipientVersion: bigint, groupKey: Bytes) => Bytes
  keysUnwrapGroupKey: (secrets: Bytes, conversation: string, version: bigint, user: string, aekVersion: bigint, wrapped: Bytes) => Bytes
  keysEncryptMessage: (groupKey: Bytes, conversation: string, version: bigint, sender: string, device: string, messageID: string, plaintext: Bytes, signingSeed: Bytes) => Freed & { nonce: Bytes, ciphertext: Bytes, signature: Bytes }
  keysDecryptMessage: (groupKey: Bytes, conversation: string, version: bigint, sender: string, device: string, messageID: string, nonce: Bytes, ciphertext: Bytes, signature: Bytes, devicePublic: Bytes) => Bytes
  keysCallKey: (groupKey: Bytes, conversation: string, version: bigint, call: string) => Bytes
  keysAccountPublic: (secrets: Bytes) => Freed & { sskPublic: Bytes, aekVersions: BigUint64Array, aekPublics: Bytes }
  keysNewAccount: (user: string, aekVersion: bigint) => Freed & { recoveryCode: string, secrets: Bytes, sealed: Bytes }
  keysSealSecrets: (user: string, code: string, secrets: Bytes) => Bytes
  keysOpenSecrets: (user: string, code: string, sealed: Bytes) => Bytes
  keysRotateAek: (secrets: Bytes) => Bytes
  keysSignAek: (secrets: Bytes, user: string) => Bytes
  keysVerifyAek: (sskPublic: Bytes, user: string, version: bigint, aekPublic: Bytes, signature: Bytes) => boolean
  keysCertifyDevice: (secrets: Bytes, user: string, device: string, dskPublic: Bytes, encryptionPublic: Bytes, issuedAt: bigint) => Bytes
  keysVerifyDevice: (sskPublic: Bytes, user: string, device: string, dskPublic: Bytes, encryptionPublic: Bytes, issuedAt: bigint, certificate: Bytes) => boolean
  keysSignDeviceRevocation: (secrets: Bytes, user: string, device: string, createdAt: bigint) => Bytes
  keysVerifyDeviceRevocation: (sskPublic: Bytes, user: string, device: string, createdAt: bigint, signature: Bytes) => boolean
  keysPairingBegin: (server: string, user: string, device: string, signingSeed: Bytes, now: bigint, lifetime: bigint) => Freed & { request: string, requestId: string, expiresAt: bigint, pairingSecret: Bytes }
  keysPairingInspect: (request: string, server: string, user: string, now: bigint) => Freed & { requestId: string, device: string, expiresAt: bigint }
  keysPairingApprove: (request: string, server: string, user: string, ownDevice: string, secrets: Bytes, recoveryCode: string, now: bigint) => Freed & { requestId: string, device: string, response: Bytes }
  keysPairingFinish: (request: string, server: string, user: string, pairingSecret: Bytes, response: Bytes, now: bigint) => Freed & { secrets: Bytes, recoveryCode: string, certificate: Bytes, issuedAt: bigint }
}

const big = (value: number) => {
  if (!Number.isSafeInteger(value))
    throw new Error('Invalid')
  return BigInt(value)
}
const num = (value: bigint) => Number(value)

/** wasm-bindgen throws a JsError whose message is the failure tag; keep only that message. */
function call<T> (work: () => T): Promise<T> {
  try {
    return Promise.resolve(work())
  } catch (error) {
    return Promise.reject(new Error(error instanceof Error ? error.message : typeof error === 'string' ? error : 'Invalid'))
  }
}
function take<T extends Freed, R> (value: T, read: (value: T) => R): R {
  try {
    return read(value)
  } finally {
    value.free()
  }
}

/** A KeysPort over the synchronous wasm functions; the Web worker and Node tests both use it. */
export function wasmKeys (wasm: WasmKeys): KeysPort {
  return {
    generateKey: () => call(() => wasm.keysGenerateKey()),
    generateSecret: () => call(() => wasm.keysGenerateKey()),
    publicKey: secret => call(() => wasm.keysPublicKey(secret)),
    signingPublic: seed => call(() => wasm.keysSigningPublic(seed)),
    signSessionApproval: (signingSeed, user, device, tokenHash) => call(() => wasm.keysSignSessionApproval(signingSeed, user, device, tokenHash)),
    wrapGroupKey: (recipientPublic, conversation, version, recipient, recipientVersion, groupKey) =>
      call(() => wasm.keysWrapGroupKey(recipientPublic, conversation, big(version), recipient, big(recipientVersion), groupKey)),
    unwrapGroupKey: (secrets, conversation, version, user, aekVersion, wrapped) =>
      call(() => wasm.keysUnwrapGroupKey(secrets, conversation, big(version), user, big(aekVersion), wrapped)),
    encryptMessage: (groupKey, context, plaintext, signingSeed) => call(() => take(
      wasm.keysEncryptMessage(groupKey, context.conversation, big(context.version), context.sender, context.device, context.messageID, plaintext, signingSeed),
      sealed => ({ nonce: sealed.nonce, ciphertext: sealed.ciphertext, signature: sealed.signature }))),
    decryptMessage: (groupKey, context, sealed, devicePublic) => call(() => wasm.keysDecryptMessage(groupKey, context.conversation, big(context.version),
      context.sender, context.device, context.messageID, sealed.nonce, sealed.ciphertext, sealed.signature, devicePublic)),
    callKey: (groupKey, conversation, version, callID) => call(() => wasm.keysCallKey(groupKey, conversation, big(version), callID)),
    accountPublic: secrets => call(() => take(wasm.keysAccountPublic(secrets), view => {
      const publics = view.aekPublics
      return { sskPublic: view.sskPublic, aeks: Array.from(view.aekVersions, (version, index) => ({ version: num(version), public: publics.slice(index * 32, index * 32 + 32) })) }
    })),
    newAccount: (user, aekVersion) => call(() => take(wasm.keysNewAccount(user, big(aekVersion)), account => ({ recoveryCode: account.recoveryCode, secrets: account.secrets, sealed: account.sealed }))),
    sealSecrets: (user, code, secrets) => call(() => wasm.keysSealSecrets(user, code, secrets)),
    openSecrets: (user, code, sealed) => call(() => wasm.keysOpenSecrets(user, code, sealed)),
    rotateAek: secrets => call(() => wasm.keysRotateAek(secrets)),
    signAek: (secrets, user) => call(() => wasm.keysSignAek(secrets, user)),
    verifyAek: (sskPublic, user, version, aekPublic, signature) => call(() => wasm.keysVerifyAek(sskPublic, user, big(version), aekPublic, signature)),
    certifyDevice: (secrets, user, device, dskPublic, encryptionPublic, issuedAt) =>
      call(() => wasm.keysCertifyDevice(secrets, user, device, dskPublic, encryptionPublic, big(issuedAt))),
    verifyDevice: (sskPublic, user, device, dskPublic, encryptionPublic, issuedAt, certificate) =>
      call(() => wasm.keysVerifyDevice(sskPublic, user, device, dskPublic, encryptionPublic, big(issuedAt), certificate)),
    signDeviceRevocation: (secrets, user, device, createdAt) => call(() => wasm.keysSignDeviceRevocation(secrets, user, device, big(createdAt))),
    verifyDeviceRevocation: (sskPublic, user, device, createdAt, signature) => call(() => wasm.keysVerifyDeviceRevocation(sskPublic, user, device, big(createdAt), signature)),
    pairingBegin: (scope, device, signingSeed, lifetime) => call(() => take(wasm.keysPairingBegin(scope.server, scope.user, device, signingSeed, big(scope.now), big(lifetime)),
      begun => ({ request: begun.request, requestID: begun.requestId, expiresAt: num(begun.expiresAt), pairingSecret: begun.pairingSecret }))),
    pairingInspect: (scope, request) => call(() => take(wasm.keysPairingInspect(request, scope.server, scope.user, big(scope.now)),
      summary => ({ requestID: summary.requestId, device: summary.device, expiresAt: num(summary.expiresAt) }))),
    pairingApprove: (scope, request, ownDevice, secrets, recoveryCode) => call(() => take(wasm.keysPairingApprove(request, scope.server, scope.user, ownDevice, secrets, recoveryCode, big(scope.now)),
      approval => ({ requestID: approval.requestId, device: approval.device, response: approval.response }))),
    pairingFinish: (scope, request, pairingSecret, response) => call(() => take(wasm.keysPairingFinish(request, scope.server, scope.user, pairingSecret, response, big(scope.now)),
      finished => ({ secrets: finished.secrets, recoveryCode: finished.recoveryCode, certificate: finished.certificate, issuedAt: num(finished.issuedAt) }))),
  }
}
