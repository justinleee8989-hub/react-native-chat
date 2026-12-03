import type { getSDK } from '@openim/wasm-client-sdk'
import type { EncryptedAttachmentDescriptor, IMMessage } from '../../../domain/types.ts'
import { encodeBytes, encodeHex } from '../../../e2ee/binary.ts'
import { voiceFileName } from '../attachment-name.ts'
import { encryptedAttachmentCause } from '../attachment-object.ts'
import { createWebAttachmentPreview } from './attachment-preview.ts'

export type WebAttachmentSDK = Pick<ReturnType<typeof getSDK>, 'getSelfUserInfo' | 'uploadFile'>

const chunkBytes = 65536
const maxWebAttachmentBytes = 256 * 1024 * 1024
/** Seals one 64 KiB chunk in the keys worker (media.rs layout; 0 original, 1 thumbnail, 2 cover). */
export type SealChunk = (total: number, index: number, plaintext: Uint8Array, key: Uint8Array, noncePrefix: Uint8Array, purpose: 0 | 1 | 2) => Promise<Uint8Array>

interface Options {
  self: string
  current: () => boolean
  seal: SealChunk
  sdk: () => Promise<WebAttachmentSDK>
  source?: (uri: string) => Promise<Blob>
  preview?: typeof createWebAttachmentPreview
}

async function selectedFile (uri: string) {
  const url = new URL(uri)
  if (url.protocol !== 'blob:' || url.origin !== globalThis.location.origin)
    throw new Error('Select a local file for encrypted upload')
  const response = await fetch(url, { credentials: 'omit', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer' })
  if (!response.ok)
    throw new Error('Select the original file again to send it')
  return response.blob()
}

/** Group-key attachments (design §5): a fresh file key per attachment, kept only inside the
 * message body that the group key protects. OpenIM's object store sees ciphertext under a
 * random name. Nothing is staged between attempts: a retry encrypts and uploads again. */
export function createGroupKeyAttachments ({ self, current, seal, sdk: loadSDK, source: readSource = selectedFile, preview: makePreview = createWebAttachmentPreview }: Options) {
  const check = () => {
    if (!current())
      throw new Error('The signed-in account changed')
  }
  const encrypt = async (blob: Blob, key: Uint8Array, nonce: Uint8Array, purpose: 0 | 1 | 2) => {
    const chunks = Math.max(1, Math.ceil(blob.size / chunkBytes))
    const parts: Blob[] = []
    for (let index = 0; index < chunks; index++) {
      check()
      const plaintext = new Uint8Array(await blob.slice(index * chunkBytes, Math.min(blob.size, (index + 1) * chunkBytes)).arrayBuffer())
      try {
        const sealed = await seal(blob.size, index, plaintext, key, nonce, purpose)
        parts.push(new Blob([new Uint8Array(sealed)], { type: 'application/octet-stream' }))
        sealed.fill(0)
      } finally {
        plaintext.fill(0)
      }
    }
    return parts
  }
  const upload = async (parts: Blob[], plaintextSize: number) => {
    const storageID = encodeHex(crypto.getRandomValues(new Uint8Array(16)).buffer)
    const file = new File(parts, `${storageID}.bin`, { type: 'application/octet-stream' })
    if (file.size !== plaintextSize + parts.length * 16)
      throw new Error('Encrypted attachment length changed')
    const sdk = await loadSDK()
    check()
    if ((await sdk.getSelfUserInfo()).data?.userID !== self)
      throw new Error('OpenIM is signed into another account')
    const result = (await sdk.uploadFile({ name: file.name, uuid: storageID, contentType: 'application/octet-stream', file, cause: encryptedAttachmentCause })).data
    check()
    if (typeof result?.url !== 'string' || !/^https?:\/\/[^\s]+$/.test(result.url))
      throw new Error('Attachment upload did not return a link')
    return result.url
  }

  return {
    /** Encrypt and upload the selected file; the descriptor goes into the message body. */
    async upload (message: IMMessage): Promise<EncryptedAttachmentDescriptor> {
      const media = message.protectedUpload
      if (!media)
        throw new Error('The message has no attachment')
      const blob = await readSource(media.uri)
      check()
      if (!Number.isSafeInteger(blob.size) || blob.size > maxWebAttachmentBytes)
        throw new Error('Encrypted attachment exceeds the Web upload limit')
      const kind = media.type === 'audio' ? 'voice' as const : media.type
      const key = crypto.getRandomValues(new Uint8Array(32))
      const nonce = crypto.getRandomValues(new Uint8Array(8))
      try {
        const url = await upload(await encrypt(blob, key, nonce, 0), blob.size)
        let thumb: Pick<EncryptedAttachmentDescriptor, 'thumb' | 'thumbSize' | 'thumbPurpose'> = {}
        if (kind === 'image' || kind === 'video') {
          const preview = await makePreview(blob, kind, current)
          try {
            const purpose = kind === 'video' ? 2 : 1
            const previewURL = await upload(await encrypt(new Blob([new Uint8Array(preview)]), key, nonce, purpose), preview.byteLength)
            thumb = { thumb: previewURL, thumbSize: preview.byteLength, thumbPurpose: kind === 'video' ? 'cover' : 'thumbnail' }
          } finally {
            preview.fill(0)
          }
        }
        return {
          url, ...thumb, kind, key: encodeBytes(key.buffer), noncePrefix: encodeBytes(nonce.buffer),
          name: media.name ?? (kind === 'voice' ? voiceFileName(media.mimeType || blob.type) : 'attachment'), mime: media.mimeType || blob.type || 'application/octet-stream', size: blob.size,
          width: media.width ?? 0, height: media.height ?? 0, duration: media.duration ?? 0,
        }
      } finally {
        key.fill(0)
      }
    },
  }
}
