import { Platform } from 'react-native'
import SDK from '@openim/rn-client-sdk'
import { CryptoDigestAlgorithm, digest, getRandomBytes } from 'expo-crypto'
import type { EncryptedAttachmentDescriptor } from '../../domain/types'
import { deviceIDFrom } from '../../e2ee/binary'
import type { E2EETransport } from './api-transport'
import { newAttachmentSecret, openEncryptedAttachment, prepareChatAttachment, type AttachmentPurpose } from './attachment.native'
import type { DeliverySDK } from './group-keys/chat'
import { lazyKeys } from './group-keys/lazy-keys'
import { nativeKeys } from './group-keys/native-keys'
import { createGroupKeySession } from './group-keys/session'
import { createNativeKeyStores } from './key-stores.native'

const sdk = async (): Promise<DeliverySDK> => ({
  getSelfUserInfo: async () => ({ data: await SDK.getSelfUserInfo() }),
  findMessageList: async options => ({ data: await SDK.findMessageList(options) }),
  createCustomMessage: async options => ({ data: await SDK.createCustomMessage(options) }),
  sendMessage: async options => ({ data: await SDK.sendMessage(options) }),
})

/** One signed-in account on this phone, on group keys (design 2026-12-02). Keys stay in the
 * app's sandbox, sealed under a keychain key; history is read from OpenIM and opened on demand. */
export function createNativeProductSession (input: E2EETransport) {
  let active = true
  let leaving = false
  const auth = { ...input, current: () => active && input.current() }
  const alive = () => auth.current() && !leaving
  const core = createGroupKeySession({
    auth, alive, platform: Platform.OS, notification: 'XIM', sdk,
    keys: lazyKeys(async () => nativeKeys(await import('@xim/e2ee'))),
    stores: createNativeKeyStores({ userID: auth.session.userID, baseURL: auth.baseURL }, auth.current),
    draftDevice: deviceIDFrom(getRandomBytes(16)),
    async upload (message) {
      if (!message.protectedUpload)
        throw new Error('The message has no attachment')
      const secret = await newAttachmentSecret()
      try {
        return await prepareChatAttachment(message.protectedUpload, secret, alive)
      } finally {
        secret.fileKey.fill(0)
        secret.noncePrefix.fill(0)
      }
    },
    sha256: async bytes => new Uint8Array(await digest(CryptoDigestAlgorithm.SHA256, bytes.slice())),
    sha512: async bytes => new Uint8Array(await digest(CryptoDigestAlgorithm.SHA512, bytes.slice())),
  })
  const prepareLogout = async () => {
    leaving = true
    await core.chat.quiesce()
  }
  return {
    ...core,
    actions: {
      ...core.actions,
      prepareLogout,
    },
    openFile: (media: EncryptedAttachmentDescriptor, role: 'original' | 'thumbnail' = 'original', purpose?: AttachmentPurpose) => openEncryptedAttachment(media, alive, role, purpose),
    prepareLogout,
    async close () {
      active = false
      await core.chat.quiesce()
      core.dispose()
    },
  }
}
