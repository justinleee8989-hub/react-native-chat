import { AttachmentKind, openAttachmentRange, planAttachmentRange, sealAttachmentFile } from '@xim/e2ee'
import { getRandomBytesAsync, randomUUID } from 'expo-crypto'
import { Directory, File, FileMode, Paths } from 'expo-file-system'

import type { EncryptedAttachmentDescriptor } from '../../features/im/domain/types'
import { encodeBytes } from '../../features/im/e2ee/binary'

const rate = 44100
const seconds = 60
const path = (file: File) => decodeURIComponent(file.uri.replace(/^file:\/\//, ''))

async function ownedRandom (length: number) {
  const random = await getRandomBytesAsync(length)
  const bytes = new Uint8Array(length)
  bytes.set(random)
  random.fill(0)
  return bytes
}

function tone () {
  const bytes = new Uint8Array(44 + rate * seconds * 2)
  const data = new DataView(bytes.buffer)
  const text = (offset: number, value: string) => {
    for (let index = 0; index < value.length; index++)
      bytes[offset + index] = value.charCodeAt(index)
  }
  text(0, 'RIFF')
  data.setUint32(4, bytes.length - 8, true)
  text(8, 'WAVEfmt ')
  data.setUint32(16, 16, true)
  data.setUint16(20, 1, true)
  data.setUint16(22, 1, true)
  data.setUint32(24, rate, true)
  data.setUint32(28, rate * 2, true)
  data.setUint16(32, 2, true)
  data.setUint16(34, 16, true)
  text(36, 'data')
  data.setUint32(40, bytes.length - 44, true)
  for (let index = 0; index < rate * seconds; index++)
    data.setInt16(44 + index * 2, Math.round(2000 * Math.sin(2 * Math.PI * 440 * index / rate)), true)
  return bytes
}

export async function prepareMedia (stage: (value: 'directory' | 'random' | 'source' | 'seal' | 'remove-source' | 'complete' | `seal-state-${number}-${number}-${number}-${number}-${number}`) => void = () => {}) {
  stage('directory')
  const run = randomUUID()
  const folder = new Directory(Paths.document, 'native-media-qa', run)
  folder.create({ intermediates: true })
  const source = new File(folder, 'synthetic-source.wav')
  const ciphertext = new File(folder, 'sealed.bin')
  const staging = new File(folder, 'sealed.tmp')
  const plaintext = tone()
  stage('random')
  const key = await ownedRandom(32)
  const nonce = await ownedRandom(8)
  let closed = false
  let corrupt = false
  stage('source')
  try {
    source.create()
    const handle = source.open(FileMode.WriteOnly)
    try {
      // Match the attachment adapter: Android's direct File.write can short-write.
      await handle.writeBytes(plaintext)
    } finally {
      handle.close()
    }
    if (source.size !== plaintext.length)
      throw new Error('Synthetic media source is incomplete')
    stage('seal')
    await sealAttachmentFile({ source: path(source), staging: path(staging), destination: path(ciphertext), plaintextBytes: BigInt(plaintext.length),
      fileKey: key.buffer, noncePrefix: nonce.buffer, kind: AttachmentKind.Original })
  } catch (error) {
    stage(`seal-state-${key.byteLength}-${nonce.byteLength}-${source.size}-${ciphertext.size}-${staging.size}`)
    plaintext.fill(0)
    key.fill(0)
    nonce.fill(0)
    throw error
  } finally {
    stage('remove-source')
    // This is a newly generated synthetic test tone, never a user attachment.
    if (source.exists)
      source.delete()
  }
  stage('complete')
  const media: EncryptedAttachmentDescriptor = {
    url: 'https://native-qa.invalid/sealed', kind: 'voice', key: encodeBytes(key.buffer), noncePrefix: encodeBytes(nonce.buffer),
    name: 'Synthetic QA tone', mime: 'audio/wav', size: plaintext.length, duration: seconds, width: 0, height: 0,
  }
  return {
    run, media,
    corruptNextRead () {
      corrupt = true
    },
    close () {
      closed = true; plaintext.fill(0); key.fill(0); nonce.fill(0)
    },
    async read (_media: EncryptedAttachmentDescriptor, start: number, length: number, current: () => boolean, signal: AbortSignal) {
      if (closed || !current() || signal.aborted)
        throw new Error('QA media reader is closed')
      const range = planAttachmentRange(BigInt(media.size), BigInt(start), BigInt(length))
      const handle = ciphertext.open(FileMode.ReadOnly)
      let sealed: Uint8Array<ArrayBuffer>
      try {
        handle.offset = Number(range.start)
        sealed = await handle.readBytes(Number(range.end - range.start + 1n))
      } finally {
        handle.close()
      }
      if (corrupt) {
        sealed[sealed.length - 1] ^= 1
        corrupt = false
      }
      const bytes = await openAttachmentRange({ plaintextBytes: BigInt(media.size), start: BigInt(start), length: BigInt(length),
        fileKey: key.buffer, noncePrefix: nonce.buffer, kind: AttachmentKind.Original, ciphertext: sealed.buffer })
      if (closed || !current() || signal.aborted || !new Uint8Array(bytes).every((byte, index) => byte === plaintext[start + index])) {
        new Uint8Array(bytes).fill(0)
        throw new Error('QA media range did not match')
      }
      return bytes
    },
  }
}
