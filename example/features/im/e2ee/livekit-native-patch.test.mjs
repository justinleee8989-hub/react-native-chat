import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import test, { mock } from 'node:test'
import vm from 'node:vm'

function fixture () {
  const cryptors = []
  let options
  let acceptKey = true
  const provider = { setSharedKey: async () => acceptKey, dispose: async () => {} }
  class Mutex {
    tail = Promise.resolve()
    async lock () {
      const previous = this.tail
      let release
      this.tail = new Promise(resolve => { release = resolve })
      await previous
      return release
    }
  }
  const livekit = {
    Mutex,
    BaseKeyProvider: class { constructor (options) { this.options = options } getOptions () { return this.options } },
    ParticipantEvent: { LocalSenderCreated: 'sender-created', LocalTrackPublished: 'published', LocalTrackUnpublished: 'unpublished' },
    RoomEvent: { TrackSubscribed: 'subscribed', TrackUnsubscribed: 'unsubscribed', SignalConnected: 'connected' },
    EncryptionEvent: { EncryptionError: 'encryption-error', ParticipantEncryptionStatusChanged: 'encryption-status' },
  }
  function cryptor (_participant, _sender, _algorithm, _provider, initialKeyIndex) {
    const record = { listeners: new Map(), addEventListener (event, callback) { this.listeners.set(event, callback) }, index: initialKeyIndex, enabled: initialKeyIndex !== undefined, disposed: false, acceptIndex: true,
      async setKeyIndex (index) { this.index = index; return this.acceptIndex },
      async setEnabled (enabled) { this.enabled = enabled; return true },
      async dispose () { this.disposed = true },
    }
    cryptors.push(record)
    return record
  }
  const webrtc = {
    RTCFrameCryptorAlgorithm: { kAesGcm: 0 },
    RTCFrameCryptorFactory: {
      createDefaultKeyProvider: value => { options = value; return provider },
      createFrameCryptorForRtpSender: cryptor,
      createFrameCryptorForRtpReceiver: cryptor,
    },
  }
  function load (name) {
    const filename = new URL(`../../../node_modules/@livekit/react-native/lib/commonjs/e2ee/${name}.js`, import.meta.url)
    const exports = {}
    vm.runInNewContext(readFileSync(filename, 'utf8'), {
      exports, TextEncoder, setTimeout: (...args) => setTimeout(...args), clearTimeout: id => clearTimeout(id), require: name => {
        if (name === 'livekit-client') return livekit
        if (name === '@livekit/react-native-webrtc') return webrtc
        if (name === 'events') return EventEmitter
        throw new Error(`Unexpected import ${name}`)
      },
    }, { filename: filename.pathname })
    return exports.default
  }
  const Provider = load('RNKeyProvider')
  const Manager = load('RNE2EEManager')
  const key = new Provider({ sharedKey: true, keyringSize: 16, discardFrameWhenCryptorNotReady: true, keyDerivationAlgorithm: 1 })
  const manager = new Manager(key)
  const local = Object.assign(new EventEmitter(), { identity: 'alice', isE2EEEnabled: true })
  const room = Object.assign(new EventEmitter(), { localParticipant: local })
  manager.setup(room)
  return { options, cryptors, key, manager, local, room, rejectKey: () => { acceptKey = false } }
}

test('native provider carries HKDF/drop configuration and changes the shared index only after acceptance', async () => {
  const f = fixture()
  assert.equal(f.options.discardFrameWhenCryptorNotReady, true)
  assert.equal(f.options.keyDerivationAlgorithm, 1)
  await f.key.setSharedKey(new Uint8Array(32), 7)
  assert.equal(f.key.getLatestKeyIndex('alice'), 7)
  assert.equal(f.key.getLatestKeyIndex('bob'), 7)
  f.rejectKey()
  assert.equal(await f.key.setSharedKey(new Uint8Array(32), 8), false)
  assert.equal(f.key.getLatestKeyIndex('alice'), 7)
  await assert.rejects(f.key.setSharedKey(new Uint8Array(32), 16), /outside/)
})

test('published senders wait for native readiness and all existing and later tracks follow the new key index', async () => {
  const f = fixture()
  await f.manager.setSharedKey(new Uint8Array(32), 3)
  const first = { sender: {} }
  f.local.emit('sender-created', first.sender, first)
  f.local.emit('published', { trackSid: 'first', isEncrypted: true, track: first })
  await f.manager.waitForTrackEncryption('first')
  assert.equal(f.cryptors[0].index, 3)
  assert.equal(f.cryptors[0].enabled, true)
  await f.manager.setSharedKey(new Uint8Array(32), 4)
  assert.equal(f.cryptors[0].index, 4)
  const second = { sender: {} }
  f.local.emit('sender-created', second.sender, second)
  f.local.emit('published', { trackSid: 'second', isEncrypted: true, track: second })
  await f.manager.waitForTrackEncryption('second')
  assert.equal(f.cryptors[1].index, 4)
  const failures = []
  f.manager.on('encryption-error', error => failures.push(error))
  f.cryptors[0].listeners.get('framecryptorstatechanged')({ state: 'encryptionFailed' })
  assert.equal(failures.length, 1)
  f.cryptors[0].acceptIndex = false
  await assert.rejects(f.manager.setSharedKey(new Uint8Array(32), 5), /index update failed/)
  await f.manager.dispose()
  assert.ok(f.cryptors.every(item => item.disposed))
  assert.equal(f.local.listenerCount('published'), 0)
  assert.equal(f.room.listenerCount('subscribed'), 0)
  await assert.rejects(f.manager.setSharedKey(new Uint8Array(32), 6), /disposed/)
})

test('unencrypted publications cannot satisfy the capture barrier', async () => {
  const f = fixture()
  const errors = []
  f.manager.on('encryption-error', error => errors.push(error))
  f.local.emit('published', { trackSid: 'plain', isEncrypted: false, track: { sender: {} } })
  await assert.rejects(f.manager.waitForTrackEncryption('plain'), /Unencrypted/)
  assert.equal(f.cryptors.length, 0)
  assert.equal(errors.length, 1)
  await assert.rejects(f.manager.waitForTrackEncryption('missing'), /No encrypted/)
  await f.manager.dispose()
})


test('native sender encryption is ready synchronously before negotiation and publication', async () => {
  const f = fixture()
  await f.manager.setSharedKey(new Uint8Array(32), 7)
  const sender = {}
  const track = { sender, mediaStreamID: 'capture', mediaStreamTrack: { enabled: false } }
  f.local.emit('sender-created', sender, track)
  assert.equal(f.cryptors.length, 1)
  assert.equal(f.cryptors[0].enabled, true)
  assert.equal(f.cryptors[0].index, 7)
  f.local.emit('published', { trackSid: 'first', isEncrypted: true, track })
  await f.manager.waitForTrackEncryption('first')
  assert.equal(f.cryptors.length, 1, 'Publication must reuse the cryptor installed before negotiation')
  await f.manager.setSharedKey(new Uint8Array(32), 8)
  assert.equal(f.cryptors[0].index, 8)
  await f.manager.dispose()
})

test('sender created before publication follows a concurrent key update and is disposed on failure', async () => {
  const f = fixture()
  await f.manager.setSharedKey(new Uint8Array(32), 3)
  f.local.emit('sender-created', {}, { mediaStreamID: 'not-published', mediaStreamTrack: { enabled: false } })
  assert.equal(f.cryptors.length, 1)
  await f.manager.setSharedKey(new Uint8Array(32), 4)
  assert.equal(f.cryptors[0].index, 4)
  await f.manager.dispose()
  assert.equal(f.cryptors[0].disposed, true)
  assert.equal(f.local.listenerCount('sender-created'), 0)
})


test('a publication cannot fall back to attaching encryption after negotiation', async () => {
  const f = fixture()
  const errors = []
  f.manager.on('encryption-error', error => errors.push(error))
  await f.manager.setSharedKey(new Uint8Array(32), 3)
  f.local.emit('published', { trackSid: 'late', isEncrypted: true, track: { sender: {} } })
  await assert.rejects(f.manager.waitForTrackEncryption('late'), /before negotiation/)
  assert.equal(f.cryptors.length, 0)
  assert.equal(errors.length, 1)
  await f.manager.dispose()
})

test('unpublishing and republishing uses a fresh pre-negotiation sender with the current key', async () => {
  const f = fixture()
  await f.manager.setSharedKey(new Uint8Array(32), 3)
  const first = { sender: {} }
  f.local.emit('sender-created', first.sender, first)
  const publication = { trackSid: 'old', isEncrypted: true, track: first }
  f.local.emit('published', publication)
  await f.manager.waitForTrackEncryption('old')
  f.local.emit('unpublished', publication)
  await f.manager.setSharedKey(new Uint8Array(32), 4)
  assert.equal(f.cryptors[0].disposed, true)
  const second = { sender: {} }
  f.local.emit('sender-created', second.sender, second)
  assert.equal(f.cryptors[1].enabled, true)
  assert.equal(f.cryptors[1].index, 4)
  f.local.emit('published', { trackSid: 'new', isEncrypted: true, track: second })
  await f.manager.waitForTrackEncryption('new')
  await f.manager.dispose()
})

test('native factory sends the initial key only for opted-in senders and rejects invalid indices', () => {
  const filename = new URL('../../../node_modules/@livekit/react-native-webrtc/lib/commonjs/RTCFrameCryptorFactory.js', import.meta.url)
  const calls = []
  let succeeds = true
  let legacy = false
  const exports = {}
  vm.runInNewContext(readFileSync(filename, 'utf8'), { exports, require: name => {
    if (name === 'base64-js') return {}
    if (name === 'react-native') return { NativeModules: { WebRTCModule: { frameCryptorFactoryCreateFrameCryptor: value => { calls.push(value); return !succeeds ? null : legacy || value.initialKeyIndex === undefined ? 'cryptor' : 'xim-frame-ready-v2:' + value.initialKeyIndex + ':cryptor' } } } }
    if (name === './RTCFrameCryptor' || name === './RTCKeyProvider') return class {}
    throw new Error('Unexpected native factory dependency')
  } })
  const factory = exports.default
  const sender = { _peerConnectionId: 1, _id: 'sender' }
  factory.createFrameCryptorForRtpSender('alice', sender, 0, { _id: 'keys' }, 7)
  assert.equal(calls[0].initialKeyIndex, 7)
  assert.equal(calls[0].type, 'sender')
  factory.createFrameCryptorForRtpSender('alice', sender, 0, { _id: 'keys' })
  assert.equal('initialKeyIndex' in calls[1], false)
  factory.createFrameCryptorForRtpReceiver('bob', sender, 0, { _id: 'keys' })
  assert.equal('initialKeyIndex' in calls[2], false)
  for (const index of [-1, 256, NaN, Infinity, 1.5, true, '7', null])
    assert.throws(() => factory.createFrameCryptorForRtpSender('alice', sender, 0, { _id: 'keys' }, index), /outside/)
  assert.equal(calls.length, 3)
  legacy = true
  assert.throws(() => factory.createFrameCryptorForRtpSender('alice', sender, 0, { _id: 'keys' }, 7), /acknowledgement/)
  succeeds = false
  assert.throws(() => factory.createFrameCryptorForRtpSender('alice', sender, 0, { _id: 'keys' }, 7), /acknowledgement/)
})

function senderFixture (replace) {
  const filename = new URL('../../../node_modules/@livekit/react-native-webrtc/lib/commonjs/RTCRtpSender.js', import.meta.url)
  const exports = {}
  vm.runInNewContext(readFileSync(filename, 'utf8'), {
    exports, require: name => {
      if (name === 'react-native') return { NativeModules: { WebRTCModule: { senderReplaceTrack: replace } } }
      if (name === './RTCRtpSendParameters') return class {}
      throw new Error(`Unexpected import ${name}`)
    },
  }, { filename: filename.pathname })
  const original = { id: 'original' }
  return new exports.default({ id: 'sender', peerConnectionId: 7, track: original, rtpParameters: {} })
}

test('installed native sender preserves track on rejection or missing confirmation', async () => {
  for (const result of [false, undefined, null, 'true', 0, 2, '1']) {
    const sender = senderFixture(async () => result)
    const original = sender.track
    await assert.rejects(sender.replaceTrack(null), /did not confirm/)
    assert.equal(sender.track, original)
  }
  const sender = senderFixture(async () => { throw new Error('native rejected') })
  const original = sender.track
  await assert.rejects(sender.replaceTrack(null), /native rejected/)
  assert.equal(sender.track, original)
})

test('installed native sender changes track only after exact native acknowledgment', async () => {
  let release
  const calls = []
  const sender = senderFixture((...args) => { calls.push(args); return new Promise(resolve => { release = resolve }) })
  const original = sender.track
  const pause = sender.replaceTrack(null)
  assert.equal(sender.track, original)
  assert.deepEqual(calls[0], [7, 'sender', null])
  release(true)
  await pause
  assert.equal(sender.track, null)
  const resume = sender.replaceTrack(original)
  assert.equal(sender.track, null)
  assert.deepEqual(calls[1], [7, 'sender', 'original'])
  release(true)
  await resume
  assert.equal(sender.track, original)
})

test('installed native sender accepts the iOS new-architecture acknowledgment', async () => {
  // iOS hands the native @true to JS as the number 1; a physical iPhone left every
  // mid-call rekey while only the boolean was accepted.
  const sender = senderFixture(async () => 1)
  await sender.replaceTrack(null)
  assert.equal(sender.track, null)
})

test('a remote track left undecryptable past the Web grace ends the call; recovery or removal cancels it', async () => {
  const web = readFileSync(new URL('../infrastructure/e2ee/web/call.ts', import.meta.url), 'utf8')
  const native = readFileSync(new URL('../../../node_modules/@livekit/react-native/lib/commonjs/e2ee/RNE2EEManager.js', import.meta.url), 'utf8')
  assert.match(web, /MISSING_KEY_GRACE_MS = 20_000\b/)
  assert.match(native, /RECEIVER_KEY_GRACE_MS = 20000;/)
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const f = fixture()
    await f.manager.setSharedKey(new Uint8Array(32), 2)
    const errors = []
    f.manager.on('encryption-error', error => errors.push(error))
    const subscribe = async sid => {
      f.room.emit('subscribed', {}, { trackSid: sid, isEncrypted: true, track: { receiver: {} } }, { identity: 'bob' })
      for (let i = 0; i < 10; i++) await Promise.resolve()
      return f.cryptors.at(-1)
    }
    const audio = await subscribe('audio')
    const state = (cryptor, value) => cryptor.listeners.get('framecryptorstatechanged')({ state: value })
    state(audio, 'missingKey')
    mock.timers.tick(19_999)
    state(audio, 'decryptionFailed')
    state(audio, 'ok')
    mock.timers.tick(20_000)
    assert.equal(errors.length, 0)
    state(audio, 4)
    mock.timers.tick(20_000)
    assert.equal(errors.length, 1)
    assert.match(errors[0].message, /no usable key/)
    const video = await subscribe('video')
    state(video, 'missingKey')
    f.room.emit('unsubscribed', {}, { trackSid: 'video' })
    for (let i = 0; i < 10; i++) await Promise.resolve()
    assert.equal(video.disposed, true)
    const late = await subscribe('late')
    state(late, 'decryptionFailed')
    await f.manager.dispose()
    state(late, 'missingKey')
    mock.timers.tick(40_000)
    assert.equal(errors.length, 1)
  } finally {
    mock.timers.reset()
  }
})
