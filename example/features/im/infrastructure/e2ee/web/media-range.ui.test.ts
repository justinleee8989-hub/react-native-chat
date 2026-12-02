import { afterEach, beforeEach, expect, it, jest } from '@jest/globals'
import { createWebMediaReader, type WasmMediaBindings } from './media-range'

const saved = new Map<string, PropertyDescriptor | undefined>()
const free = jest.fn()
const planAttachmentRange = jest.fn<WasmMediaBindings['planAttachmentRange']>()
const openAttachmentRange = jest.fn<WasmMediaBindings['openAttachmentRange']>()
const request = jest.fn<typeof fetch>()
const media = { url: 'https://objects.example.test/cipher', size: 4, key: btoa('k'.repeat(32)), noncePrefix: btoa('n'.repeat(8)), mime: 'video/mp4', name: 'movie', width: 1, height: 1, duration: 1 }

function setGlobal (key: string, value: unknown) {
  if (!saved.has(key))
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
  Object.defineProperty(globalThis, key, { configurable: true, value })
}

beforeEach(() => {
  jest.clearAllMocks()
  setGlobal('window', undefined)
  setGlobal('isSecureContext', true)
  setGlobal('fetch', request)
  planAttachmentRange.mockReturnValue({ start: 0n, end: 19n, total: 20n, free })
  openAttachmentRange.mockReturnValue(Uint8Array.of(7))
  let delivered = false
  request.mockResolvedValue({
    status: 206,
    headers: { get: (name: string) => name === 'Content-Range' ? 'bytes 0-19/20' : null },
    body: { getReader: () => ({
      read: async () => {
        if (delivered)
          return { done: true }
        delivered = true
        return { done: false, value: new Uint8Array(20) }
      },
      releaseLock: () => {},
    }) },
  } as unknown as Response)
})

afterEach(() => {
  for (const [key, descriptor] of saved)
    if (descriptor)
      Object.defineProperty(globalThis, key, descriptor)
    else
      Reflect.deleteProperty(globalThis, key)
  saved.clear()
})

it('returns only authenticated bytes and wipes the WASM boundary copies', async () => {
  const intermediate = Uint8Array.of(7)
  openAttachmentRange.mockReturnValue(intermediate)
  const read = createWebMediaReader({ planAttachmentRange, openAttachmentRange })
  const bytes = await read(media, 1, 1, () => true)
  expect(new Uint8Array(bytes)).toEqual(Uint8Array.of(7))
  expect(intermediate[0]).toBe(0)
  expect(free).toHaveBeenCalledTimes(1)
  expect(openAttachmentRange.mock.calls[0][4].every(byte => byte === 0)).toBe(true)
  expect(request).toHaveBeenCalledWith(media.url, expect.objectContaining({ credentials: 'omit' }))
})

it('does not expose late plaintext when the account changes during WASM work', async () => {
  let current = true
  const intermediate = Uint8Array.of(9)
  openAttachmentRange.mockImplementation(() => {
    current = false
    return intermediate
  })
  const read = createWebMediaReader({ planAttachmentRange, openAttachmentRange })
  await expect(read(media, 1, 1, () => current)).rejects.toThrow('no longer active')
  expect(intermediate[0]).toBe(0)
})

it('keeps authentication failures terminal and still erases the key copy', async () => {
  openAttachmentRange.mockImplementation(() => {
    throw new Error('authentication')
  })
  const read = createWebMediaReader({ planAttachmentRange, openAttachmentRange })
  await expect(read(media, 1, 1, () => true)).rejects.toThrow('authentication')
  expect(openAttachmentRange.mock.calls[0][4].every(byte => byte === 0)).toBe(true)
})

it('rejects unbounded range plans before downloading and still frees the plan', async () => {
  planAttachmentRange.mockReturnValue({ start: 0n, end: 20n, total: 20n, free })
  const read = createWebMediaReader({ planAttachmentRange, openAttachmentRange })
  await expect(read(media, 1, 1, () => true)).rejects.toThrow('Invalid encrypted media range')
  expect(free).toHaveBeenCalledTimes(1)
  expect(request).not.toHaveBeenCalled()
})

it('requires an isolated secure worker', () => {
  setGlobal('window', {})
  expect(() => createWebMediaReader({ planAttachmentRange, openAttachmentRange })).toThrow('secure browser worker')
  setGlobal('window', undefined)
  setGlobal('isSecureContext', false)
  expect(() => createWebMediaReader({ planAttachmentRange, openAttachmentRange })).toThrow('secure browser worker')
})
