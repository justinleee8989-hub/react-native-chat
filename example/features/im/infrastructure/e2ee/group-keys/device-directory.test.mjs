import assert from 'node:assert/strict'
import test from 'node:test'
import { createDeviceDirectory, decodeDirectoryRecord, encodeDirectoryRecord } from './device-directory.ts'

const key = fill => new Uint8Array(32).fill(fill)
const entry = (devices = ['d1']) => ({ userID: 'bob', sskPublic: key(1), previousSsks: [],
  devices: devices.map(deviceID => ({ deviceID, dskPublic: key(2), encryptionPublic: key(3), certificate: new Uint8Array([9]), platform: 'iOS', active: true, issuedAt: 5 })),
  revocations: [] })
// Every certificate verifies: these tests are of where the devices come from, not of the checks.
const keys = { verifyDevice: async () => true, verifyDeviceRevocation: async () => true }

function setup (stored, offline) {
  let time = 1_000_000
  const state = { online: true, reads: 0, answer: entry() }
  const api = { async deviceFind () {
    state.reads++
    if (!state.online)
      throw new Error('Network request failed')
    return [state.answer]
  } }
  const records = new Map(stored ? [['bob', stored]] : [])
  const store = { read: async userID => records.get(userID), write: async (userID, record) => {
    records.set(userID, record)
  } }
  const directory = createDeviceDirectory(api, keys, { now: () => time, store: async () => store, offline })
  return { directory, state, records, pass: ms => { time += ms } }
}

test('offline, a read of the devices older than 5 minutes is still used', async () => {
  const h = setup()
  assert.ok(await h.directory.signer('bob', 'd1', 1))
  h.state.online = false
  h.pass(6 * 60_000)
  assert.ok(await h.directory.signer('bob', 'd1', 1))
  assert.equal(h.state.reads, 2)
})

test('after a restart offline, the devices last read are read back from this device', async () => {
  const first = setup()
  await first.directory.signer('bob', 'd1', 1)
  await new Promise(resolve => setImmediate(resolve))
  const kept = first.records.get('bob')
  assert.ok(kept)
  const again = setup(decodeDirectoryRecord(JSON.parse(JSON.stringify(encodeDirectoryRecord(kept))), 'bob'))
  again.state.online = false
  again.pass(24 * 3600_000)
  assert.ok(await again.directory.signer('bob', 'd1', 1))
})

test('a device the kept read does not have is looked for on the server, and waits for it offline', async () => {
  const h = setup()
  await h.directory.signer('bob', 'd1', 1)
  h.state.online = false
  await assert.rejects(h.directory.signer('bob', 'd2', 1), /Network request failed/)
  h.state.online = true
  h.state.answer = entry(['d1', 'd2'])
  assert.ok(await h.directory.signer('bob', 'd2', 1))
})

test('the devices are read from the server again after forget, the kept read used only if that fails', async () => {
  const h = setup()
  await h.directory.signer('bob', 'd1', 1)
  h.directory.forget('bob')
  await h.directory.signer('bob', 'd1', 1)
  assert.equal(h.state.reads, 2)
  h.directory.forget('bob')
  h.state.online = false
  assert.ok(await h.directory.signer('bob', 'd1', 1))
  assert.equal(h.state.reads, 3)
})

test('with nothing read before, an unreachable server is still an error', async () => {
  const h = setup()
  h.state.online = false
  await assert.rejects(h.directory.signer('bob', 'd1', 1), /Network request failed/)
  await assert.rejects(h.directory.devices('bob'), /Network request failed/)
})

test('a stored record that is not one reads as none', () => {
  assert.equal(decodeDirectoryRecord({ at: 1, entry: { userID: 'eve' } }, 'bob'), undefined)
  assert.equal(decodeDirectoryRecord('junk', 'bob'), undefined)
})

test('offline, messages opened one after another ask the server once, not each', async () => {
  const h = setup()
  await h.directory.signer('bob', 'd1', 1)
  h.state.online = false
  h.pass(6 * 60_000)
  for (let message = 0; message < 50; message++)
    assert.ok(await h.directory.signer('bob', 'd1', 1))
  assert.equal(h.state.reads, 2)
  h.pass(31_000)
  await h.directory.signer('bob', 'd1', 1)
  assert.equal(h.state.reads, 3)
})

test('known to be offline, the kept read is used without asking the server, however old', async () => {
  const status = { offline: false }
  const h = setup(undefined, () => status.offline)
  await h.directory.signer('bob', 'd1', 1)
  h.state.online = false
  status.offline = true
  h.pass(24 * 3600_000)
  assert.ok(await h.directory.signer('bob', 'd1', 1))
  assert.equal(h.state.reads, 1)
  // A device it does not have is still looked for.
  await assert.rejects(h.directory.signer('bob', 'd2', 1), /Network request failed/)
  assert.equal(h.state.reads, 2)
  // Online again, an old read is read again.
  h.state.online = true
  status.offline = false
  h.pass(31_000)
  assert.ok(await h.directory.signer('bob', 'd1', 1))
  assert.equal(h.state.reads, 3)
})

test('a device\'s certificate is checked once per read of the devices, not once per message', async () => {
  let time = 1_000_000
  let checks = 0
  const counting = { verifyDevice: async () => {
    checks++
    return true
  }, verifyDeviceRevocation: async () => true }
  const api = { deviceFind: async () => [entry()] }
  const directory = createDeviceDirectory(api, counting, { now: () => time })
  for (let message = 0; message < 5; message++)
    assert.ok(await directory.signer('bob', 'd1', 1))
  assert.equal(checks, 1)
  // A new read of the devices is checked afresh.
  directory.forget('bob')
  time += 1
  assert.ok(await directory.signer('bob', 'd1', 1))
  assert.equal(checks, 2)
})

test('a certificate check that fails with an error is asked again for the next message', async () => {
  let calls = 0
  const flaky = { verifyDevice: async () => {
    calls++
    if (calls === 1)
      throw new Error('Invalid')
    return true
  }, verifyDeviceRevocation: async () => true }
  const directory = createDeviceDirectory({ deviceFind: async () => [entry()] }, flaky, { now: () => 1_000_000 })
  await assert.rejects(directory.signer('bob', 'd1', 1), /Invalid/)
  assert.ok(await directory.signer('bob', 'd1', 1))
})
