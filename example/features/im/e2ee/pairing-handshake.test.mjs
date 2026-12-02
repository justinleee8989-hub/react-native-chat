import assert from 'node:assert/strict'
import test from 'node:test'
import { createPairingApprover } from './pairing-approver.ts'
import { createPairingLifecycle } from './pairing-lifecycle.ts'
import { pairingCheckCode, parsePairSignal } from './pairing-signal.ts'

const server = 'https://chat.test'
const flush = async () => { for (let i = 0; i < 40; i++) await new Promise(resolve => setImmediate(resolve)) }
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
  return {
    sent,
    subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener) },
    send: async signal => {
      sent.push(signal.kind)
      const forwarded = tamper({ ...signal })
      const data = { userID: 'alice', ...forwarded, payload: Buffer.from(forwarded.payload).toString('base64') }
      setImmediate(() => listeners.forEach(listener => listener({ key: 'xim.e2ee.pair.signal', data: JSON.stringify(data) })))
    },
  }
}

function devices (t, bus, code = pairingCode()) {
  const trace = { newCode: undefined, states: [] }
  const lifecycle = createPairingLifecycle({
    current: () => true,
    subscribe: bus.subscribe,
    onCode: () => {}, onError: () => {}, onComplete: () => {},
    parse: () => undefined,
    handshake: { userID: 'alice', deviceID: 'xd_new', sha256, send: bus.send, onCheckCode: value => { trace.newCode = value } },
    create: () => ({ begin: async () => code, cancel: async () => {}, resume: async () => false, finish: async () => {} }),
  })
  const approver = createPairingApprover({
    userID: 'alice', deviceID: 'xd_phone', server, sha256, random, send: bus.send, subscribe: bus.subscribe,
    onChange: state => trace.states.push(state),
  })
  t.after(() => { lifecycle.dispose(); approver.dispose() })
  return { trace, approver, last: () => trace.states.at(-1) }
}

test('a trusted device sees the same check code as the new device after one tap', async t => {
  const bus = relay()
  const code = pairingCode()
  const { trace, approver, last } = devices(t, bus, code)
  await flush()
  assert.deepEqual(last(), { step: 'offered', deviceID: 'xd_new' })
  await approver.check()
  await flush()
  assert.equal(last().step, 'compare')
  assert.match(last().checkCode, /^\d{3} \d{3}$/)
  assert.equal(last().checkCode, trace.newCode)
  assert.equal(last().qr, code.qr)
  assert.deepEqual(bus.sent, ['offer', 'nonce', 'reveal'])
})

test('a reveal delivered after its request timed out still lets both sides compare', async t => {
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
  assert.equal(last().step, 'compare')
  assert.equal(last().checkCode, trace.newCode)
  t.mock.timers.tick(2000)
  await flush()
  assert.deepEqual(bus.sent, ['offer', 'nonce', 'reveal', 'reveal'])
  assert.equal(trace.newCode, last().checkCode)
})

test('a relay that swaps the revealed request is caught by the commitment', async t => {
  const forged = pairingCode('xd_attacker', 9)
  const bus = relay(signal => signal.kind === 'reveal' ? { ...signal, payload: new TextEncoder().encode(forged.qr) } : signal)
  const { approver, last } = devices(t, bus)
  await flush()
  await approver.check()
  await flush()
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
  assert.equal(last().step, 'compare')
  assert.equal(last().qr, forged.qr)
  assert.notEqual(last().checkCode, trace.newCode)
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
