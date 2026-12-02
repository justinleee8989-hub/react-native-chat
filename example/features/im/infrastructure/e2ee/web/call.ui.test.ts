import { afterEach, beforeEach, expect, it, jest } from '@jest/globals'
import { createLocalAudioTrack, createLocalVideoTrack, type Room } from 'livekit-client'
import { webcrypto } from 'node:crypto'
import { getWebEncryptionSession } from '../../openim/client.web'
import { createWebCallEncryption, MISSING_KEY_GRACE_MS } from './call'
import { callKeyProof, observeCallWorker } from './call-worker'

jest.mock('../../../application/store', () => ({ captureOpenIMSession: () => () => true }))
jest.mock('../../openim/client.web', () => ({ getWebEncryptionSession: jest.fn() }))
jest.mock('./call-worker', () => ({ ...jest.requireActual<object>('./call-worker'), callKeyProof: jest.fn(), observeCallWorker: jest.fn() }))
jest.mock('livekit-client', () => ({
  BaseKeyProvider: class {
    onSetEncryptionKey () {}
    getKeys () {
      return []
    }
    removeAllListeners () {}
  },
  createLocalAudioTrack: jest.fn(), createLocalVideoTrack: jest.fn(), isE2EESupported: () => true,
  RoomEvent: { EncryptionError: 'encryption-error' }, Track: { Source: { Microphone: 'microphone', Camera: 'camera' } },
}))

const auth = { baseURL: 'https://chat.test', session: { userID: 'alice', imToken: 'fixture', chatToken: 'fixture' } }
const descriptors = new Map<string, PropertyDescriptor | undefined>()
beforeEach(() => {
  for (const name of ['crypto', 'Worker', 'window', 'isSecureContext'])
    descriptors.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
  Object.defineProperty(globalThis, 'crypto', { configurable: true, value: webcrypto })
  Object.defineProperty(globalThis, 'Worker', { configurable: true, value: class {
    terminate () {}
  } })
  Object.defineProperty(globalThis, 'isSecureContext', { configurable: true, value: true })
  if (typeof window === 'undefined')
    Object.defineProperty(globalThis, 'window', { configurable: true, value: {} })
  jest.mocked(callKeyProof).mockResolvedValue('a'.repeat(64))
})
afterEach(() => {
  for (const [name, descriptor] of descriptors)
    if (descriptor)
      Object.defineProperty(globalThis, name, descriptor)
    else
      Reflect.deleteProperty(globalThis, name)

  descriptors.clear()
})

function setup () {
  let active = true
  const observer = { key: jest.fn<(index: number, proof: string) => Promise<void>>().mockResolvedValue(undefined),
    enabled: jest.fn<() => Promise<void>>().mockResolvedValue(undefined),
    frame: jest.fn<(id: string) => Promise<void>>().mockResolvedValue(undefined),
    forgetFrame: jest.fn<(id: string) => boolean>().mockReturnValue(true), close: jest.fn(),
  }
  jest.mocked(observeCallWorker).mockReturnValue(observer)
  const callKey = jest.fn(async () => ({ version: 1, key: new Uint8Array(32).fill(7) }))
  const binding = { current: () => active, callKey }
  const unsubscribeOwner = jest.fn<() => void>()
  const owner = {
    onInvalidated: jest.fn(() => unsubscribeOwner),
    session: jest.fn<() => Promise<typeof binding>>().mockResolvedValue(binding),
  }
  jest.mocked(getWebEncryptionSession).mockResolvedValue(owner as never)
  const tracks: { source: string, mediaStreamID: string, mediaStreamTrack: { enabled: boolean, stop: ReturnType<typeof jest.fn> }, sender: { track: { enabled: boolean, stop: ReturnType<typeof jest.fn> } | null }, pauseUpstream: ReturnType<typeof jest.fn<() => Promise<void>>>, resumeUpstream: ReturnType<typeof jest.fn<() => Promise<void>>>, stop: ReturnType<typeof jest.fn> }[] = []
  const publications = new Map<string, { track: typeof tracks[number] }>()
  const make = (source: string) => {
    const mediaStreamTrack = { enabled: true, stop: jest.fn() }
    const sender: { track: typeof mediaStreamTrack | null } = { track: mediaStreamTrack }
    const track = { source, mediaStreamID: source, mediaStreamTrack, sender, stop: jest.fn(),
      pauseUpstream: jest.fn(async () => {
        sender.track = null
      }),
      resumeUpstream: jest.fn(async () => {
        sender.track = mediaStreamTrack
      }),
    }
    tracks.push(track)
    return track
  }
  jest.mocked(createLocalAudioTrack).mockImplementation(async () => make('microphone') as never)
  jest.mocked(createLocalVideoTrack).mockImplementation(async () => make('camera') as never)
  const room = { state: 'connected', on: jest.fn(), off: jest.fn(), setE2EEEnabled: jest.fn<() => Promise<void>>().mockResolvedValue(undefined), disconnect: jest.fn<() => Promise<void>>().mockResolvedValue(undefined),
    localParticipant: {
      getTrackPublication: (source: string) => publications.get(source),
      publishTrack: jest.fn(async (track: typeof tracks[number]) => {
        expect(track.mediaStreamTrack.enabled).toBe(false)
        publications.set(track.source, { track })
      }),
      unpublishTrack: jest.fn(async (track: typeof tracks[number]) => {
        publications.delete(track.source)
      }),
    },
  }
  const failed = jest.fn()
  const encryption = createWebCallEncryption()
  const start = () => encryption.start(room as unknown as Room, { ...auth, roomID: 'call-fixture', conversationID: 'si_alice_bob', peerID: 'bob', current: () => active,
    preferences: () => ({ microphone: true, camera: false, speaker: true }), failed })
  return { encryption, start, room, tracks, failed, observer, callKey, owner, binding, unsubscribeOwner, expire: () => {
    active = false
  } }
}

it('does not create capture before the web worker confirms encryption enablement', async () => {
  const f = setup()
  let release!: () => void
  let entered!: () => void
  const held = new Promise<void>(resolve => {
    release = resolve
  })
  const enabling = new Promise<void>(resolve => {
    entered = resolve
  })
  f.observer.enabled.mockImplementation(async () => {
    entered()
    await held
  })
  const starting = f.start()
  await enabling
  try {
    await expect(f.encryption.setMicrophone(true, () => true)).rejects.toThrow()
    await expect(f.encryption.setCamera(true, () => true)).rejects.toThrow()
    expect(f.tracks).toHaveLength(0)
    release()
    await starting
    await f.encryption.setMicrophone(true, () => true)
    expect(f.observer.frame).toHaveBeenCalledWith('microphone')
    expect(f.tracks[0].mediaStreamTrack.enabled).toBe(true)
  } finally {
    release()
    await starting.catch(() => {})
    await f.encryption.close()
  }
})

it('does not finish startup or publish capture when the account changes during worker enablement', async () => {
  const f = setup()
  let release!: () => void
  let entered!: () => void
  const held = new Promise<void>(resolve => {
    release = resolve
  })
  const enabling = new Promise<void>(resolve => {
    entered = resolve
  })
  f.observer.enabled.mockImplementation(async () => {
    entered()
    await held
  })
  const starting = f.start()
  await enabling
  f.expire()
  release()
  try {
    await expect(starting).rejects.toThrow()
    expect(f.failed).toHaveBeenCalledTimes(1)
    expect(f.room.disconnect).toHaveBeenCalled()
    await expect(f.encryption.setMicrophone(true, () => true)).rejects.toThrow()
    expect(f.room.localParticipant.publishTrack).not.toHaveBeenCalled()
  } finally {
    await f.encryption.close()
  }
})

for (const phase of ['key', 'enable'] as const)
  it(`waits for pending web ${phase} work before completing close`, async () => {
    const f = setup()
    let release!: () => void
    let entered!: () => void
    let closed = false
    const held = new Promise<void>(resolve => {
      release = resolve
    })
    const active = new Promise<void>(resolve => {
      entered = resolve
    })
    const hold = async () => {
      entered()
      await held
    }
    if (phase === 'key')
      f.observer.key.mockImplementationOnce(hold)
    else
      f.room.setE2EEEnabled.mockImplementationOnce(hold)
    const starting = f.start()
    const rejected = expect(starting).rejects.toThrow()
    await active
    const closing = f.encryption.close().then(() => {
      closed = true
    })
    try {
      // The real observer rejects its waiters on close; hold this mock to check
      // that teardown also waits for the rejected operation to finish unwinding.
      await new Promise<void>(resolve => {
        setTimeout(resolve, 0)
      })
      expect(f.observer.close).toHaveBeenCalledTimes(1)
      expect(closed).toBe(false)
      expect(f.tracks).toHaveLength(0)
      release()
      await rejected
      await closing
      expect(closed).toBe(true)
      await expect(f.encryption.setMicrophone(true, () => true)).rejects.toThrow()
    } finally {
      release()
      await Promise.allSettled([starting, closing, rejected])
    }
  })



const missingKey = (index: number) => new Error(`MissingKey: missing key at index ${index} for participant phone`)
function roomEncryptionError (f: ReturnType<typeof setup>) {
  const handler = f.room.on.mock.calls.find(([event]) => event === 'encryption-error')?.[1] as ((error: Error) => void) | undefined
  if (!handler)
    throw new Error('EncryptionError listener missing')
  return handler
}


it('closes the call when a missing key slot is never installed', async () => {
  const f = setup()
  await f.start()
  jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate'] })
  try {
    roomEncryptionError(f)(missingKey(5))
    jest.advanceTimersByTime(MISSING_KEY_GRACE_MS - 1)
    expect(f.failed).not.toHaveBeenCalled()
    jest.advanceTimersByTime(1)
    expect(f.failed).toHaveBeenCalledTimes(1)
    expect(f.room.disconnect).toHaveBeenCalled()
  } finally {
    jest.useRealTimers()
    await f.encryption.close()
  }
})

for (const message of ['MissingKey: missing key at index 47 for participant phone', 'MissingKey: encryption key missing for encoding', 'InternalError: decryption failed'])
  it(`closes the call at once for "${message}"`, async () => {
    const f = setup()
    await f.start()
    roomEncryptionError(f)(new Error(message))
    expect(f.failed).toHaveBeenCalledTimes(1)
    expect(f.room.disconnect).toHaveBeenCalled()
    await f.encryption.close()
  })

it('stops pending missing-key deadlines when the call closes', async () => {
  const f = setup()
  await f.start()
  jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate'] })
  try {
    roomEncryptionError(f)(missingKey(3))
    await f.encryption.close()
    jest.advanceTimersByTime(MISSING_KEY_GRACE_MS + 1)
    expect(f.failed).not.toHaveBeenCalled()
  } finally {
    jest.useRealTimers()
  }
})

it('does not ask a disconnected room to withdraw capture it has already withdrawn', async () => {
  const f = setup()
  await f.start()
  await f.encryption.setMicrophone(true, () => true)
  // Disconnecting withdraws every publication before the call's own cleanup runs.
  await f.room.localParticipant.unpublishTrack(f.tracks[0] as never)
  f.room.localParticipant.unpublishTrack.mockClear()
  await f.encryption.close()
  expect(f.room.localParticipant.unpublishTrack).not.toHaveBeenCalled()
  expect(f.tracks[0].stop).toHaveBeenCalled()
})
