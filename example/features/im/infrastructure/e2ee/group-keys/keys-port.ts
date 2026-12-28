/** The Rust key functions (keys_api.rs), reached through wasm on Web/PC and uniffi on native.
 * Every call is stateless: secrets go in and come out as bytes, and the caller stores them.
 * Failures reject with an Error whose message is one of KeyFailure.
 */
export type KeyFailure = 'Invalid' | 'Decrypt' | 'Signature' | 'Random' | 'Recovery' | 'Request' | 'Expired' | 'Response'

export interface MessageContext {
  conversation: string
  version: number
  sender: string
  device: string
  messageID: string
}

export interface SealedMessage { nonce: Uint8Array, ciphertext: Uint8Array, signature: Uint8Array }
export interface AccountPublic { sskPublic: Uint8Array, aeks: { version: number, public: Uint8Array }[] }
export interface NewAccount { recoveryCode: string, secrets: Uint8Array, sealed: Uint8Array }
export interface PairingBegin { request: string, requestID: string, expiresAt: number, pairingSecret: Uint8Array }
export interface PairingSummary { requestID: string, device: string, expiresAt: number }
export interface PairingApproval { requestID: string, device: string, response: Uint8Array }
export interface PairingFinish { secrets: Uint8Array, recoveryCode: string, certificate: Uint8Array, issuedAt: number }
export interface PairingScope { server: string, user: string, now: number }

export interface KeysPort {
  generateKey: () => Promise<Uint8Array>
  /**
   * A new private key that belongs to this device's account record (its signing seed, its
   * certificate or pairing key). Where a key vault holds the secrets (desktop/e2ee/vault-host.cjs),
   * the caller gets an opaque handle in its place, good only as an argument back to this port.
   */
  generateSecret: () => Promise<Uint8Array>
  publicKey: (secret: Uint8Array) => Promise<Uint8Array>
  signingPublic: (seed: Uint8Array) => Promise<Uint8Array>
  /** Signs this device's approval of its own pending sign-in, named by the chat token's SHA-256. */
  signSessionApproval: (signingSeed: Uint8Array, user: string, device: string, tokenHash: Uint8Array) => Promise<Uint8Array>
  wrapGroupKey: (recipientPublic: Uint8Array, conversation: string, version: number, recipient: string, recipientVersion: number, groupKey: Uint8Array) => Promise<Uint8Array>
  unwrapGroupKey: (secrets: Uint8Array, conversation: string, version: number, user: string, aekVersion: number, wrapped: Uint8Array) => Promise<Uint8Array>
  encryptMessage: (groupKey: Uint8Array, context: MessageContext, plaintext: Uint8Array, signingSeed: Uint8Array) => Promise<SealedMessage>
  decryptMessage: (groupKey: Uint8Array, context: MessageContext, sealed: SealedMessage, devicePublic: Uint8Array) => Promise<Uint8Array>
  callKey: (groupKey: Uint8Array, conversation: string, version: number, call: string) => Promise<Uint8Array>
  accountPublic: (secrets: Uint8Array) => Promise<AccountPublic>
  /** New account secrets whose first AEK is `aekVersion` (1, or one past the replaced account's). */
  newAccount: (user: string, aekVersion: number) => Promise<NewAccount>
  sealSecrets: (user: string, code: string, secrets: Uint8Array) => Promise<Uint8Array>
  openSecrets: (user: string, code: string, sealed: Uint8Array) => Promise<Uint8Array>
  rotateAek: (secrets: Uint8Array) => Promise<Uint8Array>
  signAek: (secrets: Uint8Array, user: string) => Promise<Uint8Array>
  verifyAek: (sskPublic: Uint8Array, user: string, version: number, aekPublic: Uint8Array, signature: Uint8Array) => Promise<boolean>
  certifyDevice: (secrets: Uint8Array, user: string, device: string, dskPublic: Uint8Array, encryptionPublic: Uint8Array, issuedAt: number) => Promise<Uint8Array>
  verifyDevice: (sskPublic: Uint8Array, user: string, device: string, dskPublic: Uint8Array, encryptionPublic: Uint8Array, issuedAt: number, certificate: Uint8Array) => Promise<boolean>
  signDeviceRevocation: (secrets: Uint8Array, user: string, device: string, createdAt: number) => Promise<Uint8Array>
  verifyDeviceRevocation: (sskPublic: Uint8Array, user: string, device: string, createdAt: number, signature: Uint8Array) => Promise<boolean>
  pairingBegin: (scope: PairingScope, device: string, signingSeed: Uint8Array, lifetime: number) => Promise<PairingBegin>
  pairingInspect: (scope: PairingScope, request: string) => Promise<PairingSummary>
  pairingApprove: (scope: PairingScope, request: string, ownDevice: string, secrets: Uint8Array, recoveryCode: string) => Promise<PairingApproval>
  pairingFinish: (scope: PairingScope, request: string, pairingSecret: Uint8Array, response: Uint8Array) => Promise<PairingFinish>
  /** The recovery code to show the user. A key vault holds it behind a handle and asks the user first. */
  revealRecoveryCode?: (code: string) => Promise<string>
  /** A group key's commitment (`commitment.ts`), where a key vault holds the key behind a handle. */
  groupKeyCommitment?: (groupKey: Uint8Array) => Promise<Uint8Array>
}

/**
 * Every KeysPort method a key implementation has (wasm worker, native module, desktop vault). The
 * one list the web worker, the desktop vault and its page client accept, so they cannot drift.
 */
export const keyMethods = [
  'generateKey', 'generateSecret', 'publicKey', 'signingPublic', 'signSessionApproval', 'wrapGroupKey', 'unwrapGroupKey', 'encryptMessage', 'decryptMessage', 'callKey',
  'accountPublic', 'newAccount', 'sealSecrets', 'openSecrets', 'rotateAek', 'signAek', 'verifyAek', 'certifyDevice', 'verifyDevice',
  'signDeviceRevocation', 'verifyDeviceRevocation', 'pairingBegin', 'pairingInspect', 'pairingApprove', 'pairingFinish',
] as const satisfies readonly (keyof KeysPort)[]

/** The optional methods only a key vault has; callers take the vault's path when they exist. */
export const vaultOnlyMethods = ['revealRecoveryCode', 'groupKeyCommitment'] as const satisfies readonly (keyof KeysPort)[]

export const keyFailures: readonly string[] = ['Invalid', 'Decrypt', 'Signature', 'Random', 'Recovery', 'Request', 'Expired', 'Response']

/** The failure tag of a rejected key call, or undefined for anything else (a lost worker). */
export function keyFailure (error: unknown): KeyFailure | undefined {
  const message = error instanceof Error ? error.message : undefined
  return message && keyFailures.includes(message) ? message as KeyFailure : undefined
}
