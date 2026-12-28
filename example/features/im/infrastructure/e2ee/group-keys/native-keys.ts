import type { KeysPort } from './keys-port.ts'

type Native = typeof import('@xim/e2ee')

const big = (value: number) => {
  if (!Number.isSafeInteger(value))
    throw new Error('Invalid')
  return BigInt(value)
}
const num = (value: bigint) => Number(value)
/** uniffi takes and returns ArrayBuffers; callers keep their own Uint8Array copies. */
const ab = (value: Uint8Array) => value.slice().buffer as ArrayBuffer
const u8 = (value: ArrayBuffer) => new Uint8Array(value)
const tags = ['Invalid', 'Decrypt', 'Signature', 'Random', 'Recovery', 'Request', 'Expired', 'Response']

/** uniffi throws a KeyFailure whose tag names the failure; keep only that tag. */
function call<T> (work: () => T): Promise<T> {
  try {
    return Promise.resolve(work())
  } catch (error) {
    const tag = (error as { tag?: unknown } | undefined)?.tag
    return Promise.reject(new Error(typeof tag === 'string' && tags.includes(tag) ? tag : 'Invalid'))
  }
}

/** A KeysPort over the uniffi keys_* functions (src/bindings_keys.rs). */
export function nativeKeys (native: Native): KeysPort {
  const scopeOf = (scope: { server: string, user: string, now: number }) => native.KeysPairingScope.create({ server: scope.server, user: scope.user, now: big(scope.now) })
  const contextOf = (context: { conversation: string, version: number, sender: string, device: string, messageID: string }) =>
    native.KeysMessageContext.create({ conversation: context.conversation, version: big(context.version), sender: context.sender, device: context.device, messageId: context.messageID })
  const deviceOf = (user: string, device: string, dskPublic: Uint8Array, encryptionPublic: Uint8Array, issuedAt: number) =>
    native.KeysDevice.create({ user, device, dskPublic: ab(dskPublic), encryptionPublic: ab(encryptionPublic), issuedAt: big(issuedAt) })
  return {
    generateKey: () => call(() => u8(native.keysGenerateKey())),
    generateSecret: () => call(() => u8(native.keysGenerateKey())),
    publicKey: secret => call(() => u8(native.keysPublicKey(ab(secret)))),
    signingPublic: seed => call(() => u8(native.keysSigningPublic(ab(seed)))),
    signSessionApproval: (signingSeed, user, device, tokenHash) => call(() => u8(native.keysSignSessionApproval(ab(signingSeed), user, device, ab(tokenHash)))),
    wrapGroupKey: (recipientPublic, conversation, version, recipient, recipientVersion, groupKey) =>
      call(() => u8(native.keysWrapGroupKey(ab(recipientPublic), conversation, big(version), recipient, big(recipientVersion), ab(groupKey)))),
    unwrapGroupKey: (secrets, conversation, version, user, aekVersion, wrapped) =>
      call(() => u8(native.keysUnwrapGroupKey(ab(secrets), conversation, big(version), user, big(aekVersion), ab(wrapped)))),
    encryptMessage: (groupKey, context, plaintext, signingSeed) => call(() => {
      const sealed = native.keysEncryptMessage(ab(groupKey), contextOf(context), ab(plaintext), ab(signingSeed))
      return { nonce: u8(sealed.nonce), ciphertext: u8(sealed.ciphertext), signature: u8(sealed.signature) }
    }),
    decryptMessage: (groupKey, context, sealed, devicePublic) => call(() => u8(native.keysDecryptMessage(ab(groupKey), contextOf(context),
      native.KeysSealedMessage.create({ nonce: ab(sealed.nonce), ciphertext: ab(sealed.ciphertext), signature: ab(sealed.signature) }), ab(devicePublic)))),
    callKey: (groupKey, conversation, version, callID) => call(() => u8(native.keysCallKey(ab(groupKey), conversation, big(version), callID))),
    accountPublic: secrets => call(() => {
      const view = native.keysAccountPublic(ab(secrets))
      return { sskPublic: u8(view.sskPublic), aeks: view.aeks.map(aek => ({ version: num(aek.version), public: u8(aek.publicKey) })) }
    }),
    newAccount: (user, aekVersion) => call(() => {
      const account = native.keysNewAccount(user, big(aekVersion))
      return { recoveryCode: account.recoveryCode, secrets: u8(account.secrets), sealed: u8(account.sealed) }
    }),
    sealSecrets: (user, code, secrets) => call(() => u8(native.keysSealSecrets(user, code, ab(secrets)))),
    openSecrets: (user, code, sealed) => call(() => u8(native.keysOpenSecrets(user, code, ab(sealed)))),
    rotateAek: secrets => call(() => u8(native.keysRotateAek(ab(secrets)))),
    signAek: (secrets, user) => call(() => u8(native.keysSignAek(ab(secrets), user))),
    verifyAek: (sskPublic, user, version, aekPublic, signature) => call(() => native.keysVerifyAek(ab(sskPublic), user, big(version), ab(aekPublic), ab(signature))),
    certifyDevice: (secrets, user, device, dskPublic, encryptionPublic, issuedAt) =>
      call(() => u8(native.keysCertifyDevice(ab(secrets), deviceOf(user, device, dskPublic, encryptionPublic, issuedAt)))),
    verifyDevice: (sskPublic, user, device, dskPublic, encryptionPublic, issuedAt, certificate) =>
      call(() => native.keysVerifyDevice(ab(sskPublic), deviceOf(user, device, dskPublic, encryptionPublic, issuedAt), ab(certificate))),
    signDeviceRevocation: (secrets, user, device, createdAt) => call(() => u8(native.keysSignDeviceRevocation(ab(secrets), user, device, big(createdAt)))),
    verifyDeviceRevocation: (sskPublic, user, device, createdAt, signature) =>
      call(() => native.keysVerifyDeviceRevocation(ab(sskPublic), user, device, big(createdAt), ab(signature))),
    pairingBegin: (scope, device, signingSeed, lifetime) => call(() => {
      const begun = native.keysPairingBegin(scopeOf(scope), device, ab(signingSeed), big(lifetime))
      return { request: begun.request, requestID: begun.requestId, expiresAt: num(begun.expiresAt), pairingSecret: u8(begun.pairingSecret) }
    }),
    pairingInspect: (scope, request) => call(() => {
      const summary = native.keysPairingInspect(scopeOf(scope), request)
      return { requestID: summary.requestId, device: summary.device, expiresAt: num(summary.expiresAt) }
    }),
    pairingApprove: (scope, request, ownDevice, secrets, recoveryCode) => call(() => {
      const approval = native.keysPairingApprove(scopeOf(scope), request, ownDevice, ab(secrets), recoveryCode)
      return { requestID: approval.requestId, device: approval.device, response: u8(approval.response) }
    }),
    pairingFinish: (scope, request, pairingSecret, response) => call(() => {
      const finished = native.keysPairingFinish(scopeOf(scope), request, ab(pairingSecret), ab(response))
      return { secrets: u8(finished.secrets), recoveryCode: finished.recoveryCode, certificate: u8(finished.certificate), issuedAt: num(finished.issuedAt) }
    }),
  }
}
