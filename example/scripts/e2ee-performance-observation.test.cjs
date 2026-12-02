const assert = require('node:assert/strict')
const test = require('node:test')
const { createBackupRekeyObservation, createGroupAddObservation, createOfflineCatchupObservation } = require('./e2ee-performance-observation.cjs')

function group () {
  let time = 100
  const input = { run: 1, membersBefore: 99, devicesBefore: 300, addedDevices: 1, generation: 2, previousEpoch: '7', onlineSlots: [1, 2, 301] }
  const observer = createGroupAddObservation(input, () => time)
  const accepted = { generation: 2, epoch: '8', durable: true, canSend: true, canReceive: true }
  return { observer, input, accepted, at: value => { time = value } }
}

test('group timing ends at the last original target, not publisher return or report writing', () => {
  const f = group()
  f.at(200)
  f.observer.published({ generation: 2, epoch: '8' })
  f.at(300)
  assert.equal(f.observer.acknowledge(1, f.accepted), true)
  assert.equal(f.observer.acknowledge(1, f.accepted), false)
  f.at(400)
  f.observer.acknowledge(2, f.accepted)
  f.at(900)
  f.observer.acknowledge(301, f.accepted)
  f.at(10000)
  assert.deepEqual(f.observer.finish(), { run: 1, elapsedMs: 800, ok: true, onlineDevices: 3, advancedDevices: 3 })
  assert.throws(() => f.observer.acknowledge(1, f.accepted), /finished/)
})

test('online target snapshot cannot shrink after the action or hide incomplete recipients', () => {
  const f = group()
  f.input.onlineSlots.pop()
  f.observer.published({ generation: 2, epoch: '8' })
  f.observer.acknowledge(1, f.accepted)
  f.at(2100)
  assert.deepEqual(f.observer.finish(), { run: 1, elapsedMs: 2000, ok: false, onlineDevices: 3, advancedDevices: 1 })
})

test('bad receipt poisons the run even if valid evidence arrives afterward', () => {
  for (const value of [{ generation: 1 }, { epoch: '7' }, { durable: false }, { canSend: false }, { canReceive: false }]) {
    const f = group()
    f.observer.published({ generation: 2, epoch: '8' })
    assert.throws(() => f.observer.acknowledge(1, { ...f.accepted, ...value }), /evidence/)
    for (const slot of [1, 2, 301])
      f.observer.acknowledge(slot, f.accepted)
    assert.equal(f.observer.finish().ok, false)
  }
})

test('pre-commit, foreign and wrong-epoch evidence never counts as completion', () => {
  let f = group()
  assert.throws(() => f.observer.acknowledge(1, f.accepted), /evidence/)
  assert.equal(f.observer.fail().advancedDevices, 0)
  for (const value of [{ generation: 2, epoch: '9' }, { generation: 3, epoch: '8' }, { generation: 2, epoch: '08' }]) {
    f = group()
    assert.throws(() => f.observer.published(value), /evidence/)
    assert.equal(f.observer.finish().ok, false)
  }
  f = group()
  f.observer.published({ generation: 2, epoch: '8' })
  assert.throws(() => f.observer.acknowledge(99, f.accepted), /evidence/)
  assert.equal(f.observer.finish().advancedDevices, 0)
})

test('clock errors cannot turn into zero-duration passing samples', () => {
  const f = group()
  f.observer.published({ generation: 2, epoch: '8' })
  f.at(99)
  assert.throws(() => f.observer.acknowledge(1, f.accepted), /clock/)
  f.at(101)
  for (const slot of [1, 2, 301])
    f.observer.acknowledge(slot, f.accepted)
  assert.equal(f.observer.finish().ok, false)
  assert.throws(() => createOfflineCatchupObservation({ run: 1, pendingCommits: 1000 }, () => NaN), /clock/)
})

test('catch-up includes network completion and new send/receive probes', () => {
  let time = 50
  const observer = createOfflineCatchupObservation({ run: 4, pendingCommits: 1000 }, () => time)
  time = 4050
  assert.deepEqual(observer.complete({ appliedCommits: 1000, pendingCommits: 0, durable: true, canSend: true, canReceive: true }), { run: 4, elapsedMs: 4000, ok: true })
  assert.throws(() => observer.complete({}), /finished/)
  const partial = createOfflineCatchupObservation({ run: 5, pendingCommits: 1000 }, () => time)
  assert.throws(() => partial.complete({ appliedCommits: 999, pendingCommits: 1, durable: true, canSend: true, canReceive: true }), /evidence/)
  time = 5050
  assert.deepEqual(partial.fail(), { run: 5, elapsedMs: 1000, ok: false })
})


function rekey (clock) {
  return createBackupRekeyObservation({ run: 1, messages: 10000, network: 'wifi', keyVersion: 2 }, clock)
}
const migration = () => ({
  keyVersion: 3, coveredMessages: 10000, pendingChunks: 0, cleanupPending: false,
  messaging: { sent: 10, received: 10, failures: 0, responsive: true, observedFromStart: true, observedThroughCompletion: true },
})

test('rekey includes action-to-first-batch waiting and physical cleanup completion', () => {
  let time = 100
  const observer = rekey(() => time)
  time = 5000
  observer.published({ keyVersion: 3 })
  time = 50100
  assert.deepEqual(observer.complete(migration()), { run: 1, elapsedMs: 50000, ok: true, messagingResponsive: true })
})

test('pending cleanup, wrong version and incomplete coverage cannot finish a rekey successfully', () => {
  for (const change of [{ cleanupPending: true }, { keyVersion: 4 }, { pendingChunks: 1 }, { coveredMessages: 9999 }]) {
    const observer = rekey(() => 100)
    observer.published({ keyVersion: 3 })
    assert.throws(() => observer.complete({ ...migration(), ...change }), /evidence/)
    assert.equal(observer.fail().ok, false)
  }
  const observer = rekey(() => 100)
  assert.throws(() => observer.published({ keyVersion: 2 }), /evidence/)
  assert.equal(observer.fail().ok, false)
})

test('successful migration alone cannot pass the messaging responsiveness condition', () => {
  for (const change of [{ sent: 0 }, { received: 0 }, { failures: 1 }, { responsive: false }, { observedFromStart: false }, { observedThroughCompletion: false }]) {
    const observer = rekey(() => 100)
    observer.published({ keyVersion: 3 })
    const value = migration()
    Object.assign(value.messaging, change)
    assert.deepEqual(observer.complete(value), { run: 1, elapsedMs: 0, ok: true, messagingResponsive: false })
  }
})
