import { beforeEach, expect, it, jest } from '@jest/globals'
import { openEncryptedAttachment } from './attachment.native'

const mockExpect = expect
const mockFiles = new Map<string, Uint8Array>()
const mockDirectories = new Set<string>()
let mockFailure = false
let mockSequence = 0
let mockFetches = 0
let mockFileOpens = 0
const mockRanges: { start: bigint, length: bigint, kind: number, ciphertext: number }[] = []
const mockPlaintext = Uint8Array.of(1, 2, 3, 4)
const mockCiphertext = new Uint8Array(20).fill(7)

jest.mock('expo-crypto', () => ({ randomUUID: () => 'unused' }))
jest.mock('../openim/client', () => ({ getSDKClient: jest.fn() }))
jest.mock('./attachment-preview.native', () => ({ createAttachmentPreview: jest.fn() }))
jest.mock('expo-file-system', () => {
  const uri = (parts: (string | { uri: string })[]) => parts.map(part => typeof part === 'string' ? part : part.uri).join('/')
  class Directory {
    uri: string
    constructor (...parts: (string | { uri: string })[]) {
      this.uri = uri(parts)
    }
    get exists () {
      return mockDirectories.has(this.uri)
    }
    create () {
      mockDirectories.add(this.uri)
    }
    delete () {
      for (const key of mockFiles.keys())
        if (key.startsWith(this.uri + '/'))
          mockFiles.delete(key)
      for (const key of mockDirectories)
        if (key === this.uri || key.startsWith(this.uri + '/'))
          mockDirectories.delete(key)
    }
  }
  return {
    Directory,
    FileMode: { ReadOnly: 0, WriteOnly: 1 },
    File: class {
      uri: string
      constructor (...parts: (string | { uri: string })[]) {
        this.uri = uri(parts)
      }
      get exists () {
        return mockFiles.has(this.uri)
      }
      get size () {
        return mockFiles.get(this.uri)?.byteLength ?? 0
      }
      async copy (destination: { uri: string }) {
        mockFiles.set(destination.uri, mockFiles.get(this.uri)!.slice())
      }
      create () {
        mockFiles.set(this.uri, new Uint8Array())
      }
      delete () {
        mockFiles.delete(this.uri)
      }
      open () {
        const file = this.uri
        return {
          offset: 0 as number | null,
          writeBytes: async (bytes: Uint8Array) => {
            mockFiles.set(file, bytes.slice())
          },
          async readBytes (length: number) {
            const start = this.offset ?? 0
            this.offset = start + length
            return mockFiles.get(file)!.slice(start, start + length)
          },
          close: () => {},
        }
      }
    },
  }
})
jest.mock('./temporary-media.native', () => ({
  newAttachmentDirectory: () => {
    const { Directory } = jest.requireMock('expo-file-system') as { Directory: new (uri: string) => { create: () => void } }
    const dir = new Directory(`file:///cache/xim-e2ee/${++mockSequence}`)
    dir.create()
    return dir
  },
  previewCacheFile: async (url: string) => {
    const { File } = jest.requireMock('expo-file-system') as { File: new (uri: string) => unknown }
    return new File(`file:///cache/previews/${encodeURIComponent(url)}`)
  },
  prunePreviewCache: () => {},
}))
jest.mock('expo/fetch', () => ({
  fetch: async () => {
    mockFetches++
    let consumed = false
    return { ok: true, body: { getReader: () => ({
      read: async () => {
        if (consumed)
          return { done: true }
        consumed = true
        return { done: false, value: mockCiphertext }
      },
      releaseLock: () => {},
    }) } }
  },
}))
jest.mock('@xim/e2ee', () => ({
  AttachmentKind: { Original: 0, Thumbnail: 1, Cover: 2 },
  AttachmentFileRequest: { create: (value: unknown) => value },
  planAttachmentRange: (total: bigint) => ({ start: 0n, end: BigInt(mockCiphertext.byteLength - 1), total: BigInt(mockCiphertext.byteLength + Number(total) * 0) }),
  openAttachmentRange: async (request: { start: bigint, length: bigint, kind: number, ciphertext: ArrayBuffer }) => {
    if (mockFailure)
      throw new Error('Authentication failed')
    mockExpect(new Uint8Array(request.ciphertext)).toEqual(mockCiphertext)
    mockRanges.push({ start: request.start, length: request.length, kind: request.kind, ciphertext: request.ciphertext.byteLength })
    return mockPlaintext.slice(Number(request.start), Number(request.start + request.length)).buffer
  },
  openAttachmentFile: async (request: { source: string, staging: string, destination: string }) => {
    mockFileOpens++
    if (request.staging.slice(0, request.staging.lastIndexOf('/')) !== request.destination.slice(0, request.destination.lastIndexOf('/')) || request.staging === request.destination)
      throw new Error('Native media requires separate files in the same directory')
    if (mockFailure)
      throw new Error('Authentication failed')
    mockExpect(mockFiles.get('file://' + request.source)).toEqual(mockCiphertext)
    mockFiles.set('file://' + request.destination, mockPlaintext.slice())
  },
}))

const media = {
  kind: 'file' as const, name: '会议记录.txt', mime: 'text/plain', url: 'https://objects.example.test/cipher',
  size: 4, width: 0, height: 0, duration: 0, key: btoa(String.fromCharCode(...new Uint8Array(32))), noncePrefix: btoa(String.fromCharCode(...new Uint8Array(8))),
}
beforeEach(() => {
  mockFiles.clear(); mockDirectories.clear(); mockFailure = false; mockFetches = 0; mockFileOpens = 0; mockRanges.length = 0
})

it('keeps the original Unicode filename for sharing and removes all temporary files on dispose', async () => {
  const opened = await openEncryptedAttachment(media, () => true)
  expect(decodeURIComponent(opened.uri)).toMatch(/\/export\/会议记录\.txt$/)
  expect(mockFiles.get(opened.uri)).toEqual(mockPlaintext)
  expect(mockFiles.size).toBe(1)
  opened.dispose()
  expect(mockFiles.size).toBe(0)
  expect(mockDirectories.size).toBe(0)
})

it.each(['ciphertext', 'plaintext-part', '.plaintext-part', '. .plaintext-part', '../ciphertext', '  ..  '])('keeps a filename %s separate from the authentication staging files', async name => {
  const opened = await openEncryptedAttachment({ ...media, name }, () => true)
  expect(opened.uri).toContain('/export/')
  expect(opened.uri).not.toContain('/../')
  expect(mockFiles.get(opened.uri)).toEqual(mockPlaintext)
  opened.dispose()
  expect(mockFiles.size).toBe(0)
})

it('never leaves an export behind when authentication fails', async () => {
  mockFailure = true
  await expect(openEncryptedAttachment(media, () => true)).rejects.toThrow('Authentication failed')
  expect(mockFiles.size).toBe(0)
  expect(mockDirectories.size).toBe(0)
})

const thumbnail = { ...media, kind: 'image' as const, thumb: 'https://objects.example.test/thumb', thumbSize: 4 }
const kept = `file:///cache/previews/${encodeURIComponent(thumbnail.thumb)}`
it('opens a thumbnail shown before from its kept ciphertext, without downloading it again', async () => {
  const first = await openEncryptedAttachment(thumbnail, () => true, 'thumbnail')
  first.dispose()
  const second = await openEncryptedAttachment(thumbnail, () => true, 'thumbnail')
  expect(mockFetches).toBe(1)
  expect(mockFiles.get(second.uri)).toEqual(mockPlaintext)
  second.dispose()
  // Only the ciphertext stays.
  expect([...mockFiles.entries()]).toEqual([[kept, mockCiphertext]])
})

it('keeps no original, and drops a kept thumbnail that no longer opens', async () => {
  ;(await openEncryptedAttachment(media, () => true)).dispose()
  expect(mockFiles.size).toBe(0)
  ;(await openEncryptedAttachment(thumbnail, () => true, 'thumbnail')).dispose()
  mockFailure = true
  await expect(openEncryptedAttachment(thumbnail, () => true, 'thumbnail')).rejects.toThrow('Authentication failed')
  expect(mockFiles.has(kept)).toBe(false)
})

const photo = { ...media, kind: 'image' as const, name: 'photo.png', mime: 'image/png', thumb: 'https://objects.example.test/thumb', thumbSize: 4, thumbPurpose: 'thumbnail' as const }
const temporaryFiles = () => [...mockFiles.keys()].filter(key => key.startsWith('file:///cache/xim-e2ee/'))
const dataURI = (mime: string) => `data:${mime};base64,${btoa(String.fromCharCode(...mockPlaintext))}`

// 低-4: a picture that is only shown is decrypted in memory; its plaintext never becomes a file.
it('shows a photo from memory: no plaintext file, the ciphertext kept for the next showing', async () => {
  const opened = await openEncryptedAttachment(photo, () => true, 'original', 'show')
  expect(opened.uri).toBe(dataURI('image/png'))
  expect(mockFileOpens).toBe(0)
  expect(mockRanges).toEqual([{ start: 0n, length: 4n, kind: 0, ciphertext: mockCiphertext.byteLength }])
  expect(temporaryFiles()).toEqual([])
  expect([...mockFiles.values()].some(bytes => bytes.length === mockPlaintext.length && bytes.every((byte, i) => byte === mockPlaintext[i]))).toBe(false)
  // Kept as ciphertext: shown again without the network.
  expect(mockFiles.get('file:///cache/previews/' + encodeURIComponent(photo.url))).toEqual(mockCiphertext)
  await openEncryptedAttachment(photo, () => true, 'original', 'show')
  expect(mockFetches).toBe(1)
})

it('shows a thumbnail from memory as a JPEG, with the thumbnail key kind', async () => {
  const opened = await openEncryptedAttachment(photo, () => true, 'thumbnail', 'show')
  expect(opened.uri).toBe(dataURI('image/jpeg'))
  expect(mockRanges[0].kind).toBe(1)
  expect(temporaryFiles()).toEqual([])
})

it('still hands a photo to other apps as a file, and a shown file that is not a picture too', async () => {
  const exported = await openEncryptedAttachment(photo, () => true)
  expect(exported.uri).toMatch(/\/export\/photo\.png$/)
  exported.dispose()
  const shownFile = await openEncryptedAttachment(media, () => true, 'original', 'show')
  expect(shownFile.uri).toMatch(/^file:/)
  shownFile.dispose()
  expect(mockRanges).toEqual([])
})

it('drops a kept copy that no longer opens in memory', async () => {
  await openEncryptedAttachment(photo, () => true, 'original', 'show')
  mockFailure = true
  await expect(openEncryptedAttachment(photo, () => true, 'original', 'show')).rejects.toThrow('Authentication failed')
  expect(mockFiles.has('file:///cache/previews/' + encodeURIComponent(photo.url))).toBe(false)
  expect(temporaryFiles()).toEqual([])
})
