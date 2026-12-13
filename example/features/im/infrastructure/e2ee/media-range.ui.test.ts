import { beforeEach, expect, it, jest } from '@jest/globals'
import { openAttachmentRange, planAttachmentRange } from '@xim/e2ee'
import { fetch } from 'expo/fetch'
import type { EncryptedAttachmentDescriptor } from '../../domain/types'
import { createEncryptedMediaReader, readEncryptedMediaRange } from './media-range.native'

jest.mock('@xim/e2ee', () => ({ AttachmentKind: { Original: 0 }, planAttachmentRange: jest.fn(), openAttachmentRange: jest.fn() }))
jest.mock('expo/fetch', () => ({ fetch: jest.fn() }))
const media: EncryptedAttachmentDescriptor = { url: 'https://objects.example.test/ciphertext', size: 4, key: btoa('k'.repeat(32)), noncePrefix: btoa('n'.repeat(8)), mime: 'video/mp4', name: 'clip.mp4', width: 1, height: 1, duration: 1 }
const fetchRange = jest.mocked(fetch)
const open = jest.mocked(openAttachmentRange)
const released = jest.fn()

function response ({ status = 206, range = 'bytes 0-19/20', bytes = 20 } = {}): Awaited<ReturnType<typeof fetch>> {
  let done = false
  return {
    status,
    headers: { get: (name: string) => name === 'Content-Range' ? range : null },
    body: { getReader: () => ({
      read: async () => {
        if (done)
          return { done: true }
        done = true
        return { done: false, value: new Uint8Array(bytes) }
      },
      releaseLock: released,
    }) },
  } as unknown as Awaited<ReturnType<typeof fetch>>
}

beforeEach(() => {
  jest.mocked(planAttachmentRange).mockReturnValue({ start: 0n, end: 19n, total: 20n })
  open.mockResolvedValue(Uint8Array.of(2).buffer)
  fetchRange.mockResolvedValue(response())
})

it('requests exactly the authenticated ciphertext span and clears the bridge key', async () => {
  const result = await readEncryptedMediaRange(media, 1, 1, () => true)
  expect(new Uint8Array(result)).toEqual(Uint8Array.of(2))
  expect(planAttachmentRange).toHaveBeenCalledWith(4n, 1n, 1n)
  expect(fetchRange).toHaveBeenCalledWith(media.url, expect.objectContaining({ credentials: 'omit', redirect: 'error', headers: { Range: 'bytes=0-19', 'Accept-Encoding': 'identity', 'Cache-Control': 'no-store' } }))
  const request = open.mock.calls[0][0]
  expect(new Uint8Array(request.fileKey).every(value => value === 0)).toBe(true)
  expect(released).toHaveBeenCalledTimes(1)
})

it.each([{ status: 200 }, { range: 'bytes 0-19/21' }, { bytes: 19 }, { bytes: 21 }])('rejects fallback downloads, wrong ranges, truncation and overflow: %o', async overrides => {
  fetchRange.mockResolvedValue(response(overrides))
  await expect(readEncryptedMediaRange(media, 1, 1, () => true)).rejects.toThrow()
  expect(open).not.toHaveBeenCalled()
})

it('does not release plaintext after native authentication fails', async () => {
  open.mockRejectedValue(new Error('authentication'))
  await expect(readEncryptedMediaRange(media, 1, 1, () => true)).rejects.toThrow('authentication')
})

it('clears late plaintext when the account changes during native work', async () => {
  let current = true
  const plaintext = Uint8Array.of(2)
  open.mockImplementation(async () => {
    current = false
    return plaintext.buffer
  })
  await expect(readEncryptedMediaRange(media, 1, 1, () => current)).rejects.toThrow('no longer active')
  expect(plaintext[0]).toBe(0)
})

it('rejects cancelled and oversized requests before downloading', async () => {
  const controller = new AbortController()
  controller.abort()
  await expect(readEncryptedMediaRange(media, 1, 1, () => true, controller.signal)).rejects.toThrow()
  await expect(readEncryptedMediaRange({ ...media, size: 2000000 }, 0, 1048577, () => true)).rejects.toThrow()
  expect(fetchRange).not.toHaveBeenCalled()
})


it('resolves an OpenIM object with the account token, then reads ciphertext without credentials', async () => {
  const original = { ...media, url: 'https://api.example.test/object/encrypted/item' }
  const direct = 'https://objects.example.test/ciphertext?signature=synthetic'
  fetchRange.mockResolvedValueOnce({ ok: true, json: async () => ({ errCode: 0, data: { url: direct, expireTime: Date.now() + 120000 } }) } as unknown as Awaited<ReturnType<typeof fetch>>)
  const read = createEncryptedMediaReader('https://api.example.test', 'synthetic-token', () => true)
  await read(original, 1, 1, () => true, new AbortController().signal)
  expect(fetchRange.mock.calls[0]).toEqual(['https://api.example.test/object/access_url', expect.objectContaining({ method: 'POST', redirect: 'error', headers: expect.objectContaining({ token: 'synthetic-token' }), body: JSON.stringify({ name: 'encrypted/item' }) })])
  expect(fetchRange.mock.calls[1]).toEqual([direct, expect.objectContaining({ credentials: 'omit', redirect: 'error', headers: { Range: 'bytes=0-19', 'Accept-Encoding': 'identity', 'Cache-Control': 'no-store' } })])
  expect(original.url).toBe('https://api.example.test/object/encrypted/item')
})

it('does not fetch ciphertext when the playback lease ends during object resolution', async () => {
  let reading = true
  fetchRange.mockResolvedValueOnce({ ok: true, json: async () => {
    reading = false
    return { errCode: 0, data: { url: media.url, expireTime: Date.now() + 120000 } }
  } } as unknown as Awaited<ReturnType<typeof fetch>>)
  const read = createEncryptedMediaReader('https://api.example.test', 'synthetic-token', () => true)
  await expect(read({ ...media, url: 'https://api.example.test/object/item' }, 1, 1, () => reading, new AbortController().signal)).rejects.toThrow('no longer active')
  expect(fetchRange).toHaveBeenCalledTimes(1)
  expect(open).not.toHaveBeenCalled()
})


it('queues simultaneous authenticated ranges for the single native media worker', async () => {
  fetchRange.mockImplementation(async () => response())
  let finish: () => void = () => {}
  let entered: () => void = () => {}
  const gate = new Promise<void>(resolve => {
    finish = resolve
  })
  const started = new Promise<void>(resolve => {
    entered = resolve
  })
  let working = false
  open.mockImplementation(async () => {
    if (working)
      throw new Error('Native media worker is busy')
    working = true
    entered()
    await gate
    working = false
    return Uint8Array.of(2).buffer
  })
  const first = readEncryptedMediaRange(media, 1, 1, () => true)
  await started
  const second = readEncryptedMediaRange(media, 2, 1, () => true)
  const results = Promise.allSettled([first, second])
  await new Promise(resolve => setTimeout(resolve, 0))
  finish()
  const settled = await results
  for (const result of settled)
    if (result.status === 'rejected')
      throw result.reason
  expect(settled.map(result => result.status)).toEqual(['fulfilled', 'fulfilled'])
  expect(open).toHaveBeenCalledTimes(2)
})

/** A range body handing out `chunks` bytes at a time, each after `delays[i]` ms; stops on abort. */
function trickle (chunks: number[], delays: number[]): Awaited<ReturnType<typeof fetch>> {
  let index = 0
  return {
    status: 206,
    headers: { get: (name: string) => name === 'Content-Range' ? 'bytes 0-19/20' : null },
    body: { getReader: () => ({
      read: () => new Promise(resolve => {
        if (index >= chunks.length)
          return resolve({ done: true })
        const bytes = chunks[index]
        setTimeout(() => resolve({ done: false, value: new Uint8Array(bytes) }), delays[index])
        index++
      }),
      releaseLock: released,
    }) },
  } as unknown as Awaited<ReturnType<typeof fetch>>
}

it('keeps reading a range that arrives slowly, past what a fixed limit allowed', async () => {
  jest.useFakeTimers()
  try {
    // 45 s in all, a piece every 15 s: the 30 s limit there used to be gave this up.
    fetchRange.mockResolvedValue(trickle([5, 5, 5, 5], [15000, 15000, 15000, 0]))
    const read = readEncryptedMediaRange(media, 1, 1, () => true)
    await jest.advanceTimersByTimeAsync(46000)
    expect(new Uint8Array(await read)).toEqual(Uint8Array.of(2))
  } finally {
    jest.useRealTimers()
  }
})

it('gives up a range when nothing arrives for 20 seconds', async () => {
  jest.useFakeTimers()
  try {
    let aborted = false
    fetchRange.mockImplementation(async (_url, init) => {
      init?.signal?.addEventListener('abort', () => {
        aborted = true
      })
      return trickle([5, 5], [1000, 600000])
    })
    const read = readEncryptedMediaRange(media, 1, 1, () => true)
    const outcome = expect(read).rejects.toThrow()
    await jest.advanceTimersByTimeAsync(19000)
    expect(aborted).toBe(false)
    await jest.advanceTimersByTimeAsync(3000)
    expect(aborted).toBe(true)
    await jest.advanceTimersByTimeAsync(600000)
    await outcome
    expect(open).not.toHaveBeenCalled()
  } finally {
    jest.useRealTimers()
  }
})
