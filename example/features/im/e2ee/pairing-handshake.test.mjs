import assert from 'node:assert/strict'
import test from 'node:test'
import { createPairingApprover } from './pairing-approver.ts'
import { createPairingLifecycle } from './pairing-lifecycle.ts'
import { pairingCheckCode, parsePairSignal } from './pairing-signal.ts'

const server = 'https://chat.test'
const flush = async () => { for (let i = 0; i < 40; i++) await new Promise(resolve => setImmediate(resolve)) }
// crypto.subtle digests finish on a worker thread, after no fixed number of turns: wait for the
// outcome itself (at most about a second) where a check hashes something.
const until = async ready => { for (let i = 0; i < 50 && !ready(); i++) await new Promise(resolve => setTimeout(resolve, 20)) }
const sha256 = async bytes => new Uint8Array(await crypto.subtle.digest('SHA-256', bytes.slice()))
const random = length => crypto.getRandomValues(new Uint8Array(length))
const hex = bytes => Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')

/** A pairing v2 QR (pairing-wire.ts): u16-length-prefixed fields, base64url. */
function pairingCode (device = 'xd_new', fill = 3) {
  const encoder = new TextEncoder()
  const time = value => { const bytes = new Uint8Array(8); new DataView(bytes.buffer).setBigInt64(0, BigInt(value)); return bytes }
  const issued = Date.now()
  const expiresAt = issued + 299000
  const nonce = new Uint8Array(32).fill(fill)
  const parts = [encoder.encode(server), encoder.encode('alice'), encoder.encode(device), new Uint8Array(32).fill(1), new Uint8Array(32).fill(2), nonce, time(issued), time(expiresAt)]
  const bytes = Buffer.concat(parts.flatMap(part => [Buffer.from([part.length >> 8, part.length & 255]), Buffer.from(part)]))
  const request = 'xim-pair-v2.' + bytes.toString('base64url')
  return { qr: 'xim-pair:' + request, request, requestID: hex(nonce), deviceID: device, expiresAt }
}

/** The relaying server; `tamper` plays one that rewrites what it forwards. */
function relay (tamper = signal => signal) {
  const listeners = new Set()
  const sent = []
  const api = {
    sent,
    subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener) },
    send: async signal => {
      sent.push(signal.kind)
      if (signal.kind === 'offer')
        api.offer = signal
      const forwarded = tamper({ ...signal })
      const data = { userID: 'alice', ...forwarded, payload: Buffer.from(forwarded.payload).toString('base64') }
      setImmediate(() => listeners.forEach(listener => listener({ key: 'xim.e2ee.pair.signal', data: JSON.stringify(data) })))
    },
  }
  return api
}

function devices (t, bus, code = pairingCode(), describe) {
  const trace = { newCode: undefined, states: [], qr: undefined, errors: [] }
  const lifecycle = createPairingLifecycle({
    current: () => true,
    subscribe: bus.subscribe,
    onCode: value => { trace.qr = value }, onError: error => trace.errors.push(error.key), onComplete: () => {},
    parse: () => undefined,
    handshake: { userID: 'alice', deviceID: 'xd_new', sha256, send: bus.send, onCheckCode: value => { trace.newCode = value } },
    create: () => ({ begin: async () => code, cancel: async () => {}, resume: async () => false, finish: async () => {} }),
  })
  const approver = createPairingApprover({
    userID: 'alice', deviceID: 'xd_phone', server, sha256, random, send: bus.send, subscribe: bus.subscribe, describe,
    onChange: state => trace.states.push(state),
  })
  t.after(() => { lifecycle.dispose(); approver.dispose() })
  return { trace, approver, lifecycle, last: () => trace.states.at(-1) }
}

test('a trusted device approves only once the new device\'s check code is typed on it', async t => {
  const bus = relay()
  const code = pairingCode()
  const { trace, approver, last } = devices(t, bus, code)
  await flush()
  assert.deepEqual(last(), { step: 'offered', deviceID: 'xd_new' })
  await approver.check()
  await flush()
  // The code is shown only on the new device; the trusted one asks for it.
  assert.deepEqual(last(), { step: 'enter', deviceID: 'xd_new', wrong: 0 })
  assert.match(trace.newCode, /^\d{3} \d{3}$/)
  assert.equal(approver.enter(trace.newCode.replace(' ', '')), code.qr)
  assert.equal(approver.enter(trace.newCode), code.qr)
  assert.deepEqual(bus.sent, ['offer', 'nonce', 'reveal'])
})

test('three wrong codes void the request for good', async t => {
  const bus = relay()
  const { trace, approver, last } = devices(t, bus)
  await flush()
  await approver.check()
  await flush()
  const wrong = trace.newCode === '000 000' ? '111111' : '000000'
  // A code not typed in full is no attempt.
  assert.equal(approver.enter(''), undefined)
  assert.equal(approver.enter(wrong.slice(0, 5)), undefined)
  assert.deepEqual(last(), { step: 'enter', deviceID: 'xd_new', wrong: 0 })
  assert.equal(approver.enter(wrong), undefined)
  assert.deepEqual(last(), { step: 'enter', deviceID: 'xd_new', wrong: 1 })
  assert.equal(approver.enter(wrong), undefined)
  assert.equal(approver.enter(wrong), undefined)
  assert.deepEqual(last(), { step: 'refused' })
  // The new device hears of it: no dead code stays on its screen, it says why and to refresh.
  // Its withdraw then clears the request from the account's other devices too.
  await flush()
  assert.deepEqual(bus.sent, ['offer', 'nonce', 'reveal', 'close', 'withdraw'])
  assert.equal(trace.newCode, '')
  assert.equal(trace.qr, '')
  assert.deepEqual(trace.errors, ['e2ee.pairClosedRefused'])
  // Neither the right code now nor a repeat of the offer brings it back.
  assert.equal(approver.enter(trace.newCode), undefined)
  const shown = trace.states.length
  await bus.send({ deviceID: 'xd_new', toDeviceID: '', sessionID: bus.offer.sessionID, kind: 'offer', payload: bus.offer.payload })
  await flush()
  assert.equal(trace.states.length, shown)
})

test('saying it is not my device declines the request', async t => {
  const bus = relay()
  const { trace, approver, last } = devices(t, bus)
  await flush()
  await approver.check()
  await flush()
  approver.decline()
  assert.deepEqual(last(), { step: 'declined' })
  assert.equal(approver.enter(trace.newCode), undefined)
  await flush()
  assert.deepEqual(bus.sent.slice(-2), ['close', 'withdraw'])
  assert.equal(trace.qr, '')
  assert.deepEqual(trace.errors, ['e2ee.pairClosedDeclined'])
})

test('ignoring a request it never answered tells the new device nothing', async t => {
  const bus = relay()
  const { trace, approver } = devices(t, bus)
  await flush()
  approver.dismiss()
  approver.decline()
  await flush()
  assert.ok(!bus.sent.includes('close'))
  assert.notEqual(trace.qr, '')
  assert.deepEqual(trace.errors, [])
})

test('only the device that answered can void the request on the new device', async t => {
  const bus = relay()
  const { trace, approver } = devices(t, bus)
  await flush()
  await approver.check()
  await flush()
  const code = trace.newCode
  // Another device of the account (or anyone relaying) closing it is not listened to.
  await bus.send({ deviceID: 'xd_other', toDeviceID: 'xd_new', sessionID: bus.offer.sessionID, kind: 'close', payload: new Uint8Array(32).fill(1) })
  await flush()
  assert.equal(trace.newCode, code)
  assert.deepEqual(trace.errors, [])
})

test('a new device that refreshes its request replaces the one the trusted device shows', async t => {
  const bus = relay()
  const { trace, approver, last } = devices(t, bus)
  await flush()
  await approver.check()
  await flush()
  const stale = trace.newCode
  assert.equal(last().step, 'enter')
  // The new device's refresh: its old request is gone, a new one is offered.
  const fresh = pairingCode('xd_new', 5)
  let freshCode
  const refreshed = createPairingLifecycle({
    current: () => true,
    subscribe: bus.subscribe,
    onCode: () => {}, onError: () => {}, onComplete: () => {},
    parse: () => undefined,
    handshake: { userID: 'alice', deviceID: 'xd_new', sha256, send: bus.send, onCheckCode: value => { freshCode = value } },
    create: () => ({ begin: async () => fresh, cancel: async () => {}, resume: async () => false, finish: async () => {} }),
  })
  t.after(() => refreshed.dispose())
  await flush()
  assert.deepEqual(last(), { step: 'offered', deviceID: 'xd_new' })
  await approver.check()
  await flush()
  assert.deepEqual(last(), { step: 'enter', deviceID: 'xd_new', wrong: 0 })
  if (stale !== freshCode)
    assert.equal(approver.enter(stale), undefined)
  assert.equal(approver.enter(freshCode), fresh.qr)
  // Another device's offer still waits its turn.
  const shown = trace.states.length
  await bus.send({ deviceID: 'xd_other', toDeviceID: '', sessionID: 'e'.repeat(64), kind: 'offer', payload: bus.offer.payload })
  await flush()
  assert.equal(trace.states.length, shown)
})

test('a newer request from another device replaces one nobody has checked yet, and the old one stays away', async t => {
  const bus = relay()
  const { approver, last } = devices(t, bus)
  await flush()
  assert.deepEqual(last(), { step: 'offered', deviceID: 'xd_new' })
  const old = bus.offer
  // A sign-in abandoned there, then a new one: a device and request of its own.
  await bus.send({ deviceID: 'xd_again', toDeviceID: '', sessionID: 'e'.repeat(64), kind: 'offer', payload: old.payload })
  await flush()
  assert.deepEqual(last(), { step: 'offered', deviceID: 'xd_again' })
  // The abandoned request's repeats do not take its place back.
  await bus.send({ ...old })
  await flush()
  assert.deepEqual(last(), { step: 'offered', deviceID: 'xd_again' })
  // Once checked, the shown request keeps its place.
  await approver.check()
  await bus.send({ deviceID: 'xd_third', toDeviceID: '', sessionID: 'f'.repeat(64), kind: 'offer', payload: old.payload })
  await flush()
  assert.equal(last().step, 'waiting')
  assert.equal(last().deviceID, 'xd_again')
})

test('a new device that leaves its page after being answered closes the field for its code', async t => {
  const bus = relay()
  const { trace, approver, lifecycle, last } = devices(t, bus)
  await flush()
  await approver.check()
  await flush()
  const code = trace.newCode
  assert.equal(last().step, 'enter')
  // Background, screen off, refresh: the request is void there, and says so.
  lifecycle.dispose()
  await flush()
  assert.equal(bus.sent.at(-1), 'withdraw')
  assert.deepEqual(last(), { step: 'withdrawn' })
  assert.equal(approver.enter(code.replace(' ', '')), undefined)
  // Its offer coming late does not bring it back.
  const shown = trace.states.length
  await bus.send({ deviceID: 'xd_new', toDeviceID: '', sessionID: bus.offer.sessionID, kind: 'offer', payload: bus.offer.payload })
  await flush()
  assert.equal(trace.states.length, shown)
})

test('a request nobody answered yet just goes when the new device leaves', async t => {
  const bus = relay()
  const { lifecycle, last } = devices(t, bus)
  await flush()
  assert.equal(last().step, 'offered')
  lifecycle.dispose()
  await flush()
  assert.deepEqual(last(), { step: 'idle' })
})

test('only the device that made the request, with what it committed to, can withdraw it', async t => {
  const bus = relay()
  const { approver, last } = devices(t, bus)
  await flush()
  await approver.check()
  await flush()
  const { sessionID, payload } = bus.offer
  await bus.send({ deviceID: 'xd_other', toDeviceID: '', sessionID, kind: 'withdraw', payload })
  await bus.send({ deviceID: 'xd_new', toDeviceID: '', sessionID, kind: 'withdraw', payload: new Uint8Array(32).fill(9) })
  await bus.send({ deviceID: 'xd_new', toDeviceID: '', sessionID: 'f'.repeat(64), kind: 'withdraw', payload })
  // Addressed to one device, it is not a withdraw at all.
  await bus.send({ deviceID: 'xd_new', toDeviceID: 'xd_phone', sessionID, kind: 'withdraw', payload })
  await flush()
  assert.equal(last().step, 'enter')
})

test('a new device let in withdraws its request, so the account\'s other devices close their prompt', async t => {
  const bus = relay()
  const listeners = new Set()
  const done = { key: 'test.pair.done' }
  const lifecycle = createPairingLifecycle({
    current: () => true,
    subscribe: listener => {
      listeners.add(listener)
      const off = bus.subscribe(listener)
      return () => { listeners.delete(listener); off() }
    },
    onCode: () => {}, onError: () => {}, onComplete: () => {},
    parse: notice => notice === done ? { envelope: new ArrayBuffer(1), keyVersion: 1 } : undefined,
    handshake: { userID: 'alice', deviceID: 'xd_new', sha256, send: bus.send, onCheckCode: () => {} },
    create: () => ({ begin: async () => pairingCode(), cancel: async () => {}, resume: async () => false, finish: async () => {} }),
  })
  t.after(() => lifecycle.dispose())
  await flush()
  listeners.forEach(listener => listener(done))
  await flush()
  assert.deepEqual(bus.sent, ['offer', 'withdraw'])
})

test('the device that let the new one in closes its field quietly when the request ends', async t => {
  const bus = relay()
  const { trace, approver, lifecycle, last } = devices(t, bus)
  const bystander = []
  const other = createPairingApprover({
    userID: 'alice', deviceID: 'xd_tablet', server, sha256, random, send: bus.send, subscribe: bus.subscribe,
    onChange: state => bystander.push(state),
  })
  t.after(() => other.dispose())
  await flush()
  assert.equal(bystander.at(-1).step, 'offered')
  await approver.check()
  await flush()
  assert.ok(approver.enter(trace.newCode))
  // Let in, the new device leaves its page: no "it left" notice where it was approved, and the
  // offer the other device still shows goes away.
  lifecycle.dispose()
  await flush()
  assert.deepEqual(last(), { step: 'idle' })
  assert.deepEqual(bystander.at(-1), { step: 'idle' })
})

test('a reveal delivered after its request timed out still lets the code be typed', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const bus = relay()
  let failed = false
  const send = bus.send
  // A slow relay: the first reveal arrives, but the sender's request times out.
  bus.send = async signal => {
    await send(signal)
    if (signal.kind === 'reveal' && !failed) {
      failed = true
      throw new Error('timed out')
    }
  }
  const { trace, approver, last } = devices(t, bus)
  await flush()
  await approver.check()
  await flush()
  assert.equal(last().step, 'enter')
  t.mock.timers.tick(2000)
  await flush()
  assert.deepEqual(bus.sent, ['offer', 'nonce', 'reveal', 'reveal'])
  assert.ok(approver.enter(trace.newCode))
})

test('a relay that swaps the revealed request is caught by the commitment', async t => {
  const forged = pairingCode('xd_attacker', 9)
  const bus = relay(signal => signal.kind === 'reveal' ? { ...signal, payload: new TextEncoder().encode(forged.qr) } : signal)
  const { approver, last } = devices(t, bus)
  await flush()
  await approver.check()
  await flush()
  await until(() => last()?.step === 'invalid')
  assert.deepEqual(last(), { step: 'invalid' })
})

test('a relay that swaps both the offer and the request cannot make the codes agree', async t => {
  const forged = pairingCode('xd_new', 9)
  const code = pairingCode()
  const commitment = await sha256(new TextEncoder().encode(forged.qr))
  const bus = relay(signal => {
    if (signal.kind === 'offer')
      return { ...signal, sessionID: forged.requestID, payload: commitment }
    if (signal.kind === 'nonce')
      return { ...signal, sessionID: code.requestID }
    if (signal.kind === 'reveal')
      return { ...signal, sessionID: forged.requestID, payload: new TextEncoder().encode(forged.qr) }
    return signal
  })
  const { trace, approver, last } = devices(t, bus, code)
  await flush()
  await approver.check()
  await flush()
  assert.equal(last().step, 'enter')
  // What the new device shows does not unlock the forged request.
  assert.equal(approver.enter(trace.newCode), undefined)
})

test('a dismissed request is not offered again and signals for other devices are ignored', async t => {
  const bus = relay()
  const { approver, trace } = devices(t, bus)
  await flush()
  approver.dismiss()
  const shown = trace.states.length
  await flush()
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(trace.states.length, shown)
  const notice = { key: 'xim.e2ee.pair.signal', data: JSON.stringify({ userID: 'alice', deviceID: 'xd_new', toDeviceID: 'xd_other', sessionID: 'a'.repeat(64), kind: 'nonce', payload: Buffer.alloc(32).toString('base64') }) }
  assert.equal(parsePairSignal(notice, 'alice', 'xd_phone'), undefined)
  assert.equal(parsePairSignal({ ...notice, data: notice.data.replace('"alice"', '"bob"') }, 'bob', 'xd_other')?.kind, 'nonce')
  assert.equal(parsePairSignal(notice, 'bob', 'xd_other'), undefined)
})

test('the check code is six digits bound to both the request and the nonce', async () => {
  const { qr } = pairingCode()
  const one = await pairingCheckCode(qr, new Uint8Array(32), sha256)
  assert.match(one, /^\d{3} \d{3}$/)
  assert.equal(one, await pairingCheckCode(qr, new Uint8Array(32), sha256))
  assert.notEqual(one, await pairingCheckCode(qr, new Uint8Array(32).fill(1), sha256))
  assert.notEqual(one, await pairingCheckCode(pairingCode('xd_new', 4).qr, new Uint8Array(32), sha256))
})

test('who is asking arrives beside the request and stays with it to the code', async t => {
  const bus = relay()
  const from = { model: 'iPhone 15', os: 'iOS 18.2', ip: '113.88.12.34', location: '' }
  let answer
  const asked = []
  const { trace, approver, last } = devices(t, bus, pairingCode(), (sessionID, deviceID) => {
    asked.push([sessionID, deviceID])
    return new Promise(resolve => { answer = resolve })
  })
  await flush()
  // Shown at once, without waiting for the server.
  assert.deepEqual(last(), { step: 'offered', deviceID: 'xd_new' })
  answer(from)
  await flush()
  assert.deepEqual(last(), { step: 'offered', deviceID: 'xd_new', from })
  assert.deepEqual(asked, [[bus.offer.sessionID, 'xd_new']])
  await approver.check()
  await flush()
  assert.deepEqual(last(), { step: 'enter', deviceID: 'xd_new', wrong: 0, from })
  assert.ok(trace.newCode)
})

test('details that arrive after the request is gone are dropped', async t => {
  const bus = relay()
  let answer
  const { approver, last } = devices(t, bus, pairingCode(), () => new Promise(resolve => { answer = resolve }))
  await flush()
  approver.dismiss()
  answer({ model: 'iPhone 15', os: '', ip: '', location: '' })
  await flush()
  assert.deepEqual(last(), { step: 'idle' })
})

test('a trusted device asks once more when the server had nothing yet', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const bus = relay()
  const from = { model: 'iPhone 15', os: 'iOS 18.2', ip: '113.88.12.34', location: '' }
  const answers = [undefined, from, from]
  let asked = 0
  const { last } = devices(t, bus, pairingCode(), async () => answers[asked++])
  await flush()
  assert.equal(asked, 1)
  assert.equal(last().from, undefined)
  t.mock.timers.tick(1500)
  await flush()
  assert.equal(asked, 2)
  assert.deepEqual(last().from, from)
  // Only once more.
  t.mock.timers.tick(5000)
  await flush()
  assert.equal(asked, 2)
})
