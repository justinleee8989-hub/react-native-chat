const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const { createColdListPairObservation } = require('./e2ee-performance-cold-list.cjs')
const { collectPerformanceSeries } = require('./e2ee-performance-runner.cjs')

// Synthetic boundary fixtures are unit-test input, never device measurements.
const fixture = { messages: 10000, deviceSlot: 1, encryptedSHA256: 'a'.repeat(64), baselineSHA256: 'b'.repeat(64), datasetSHA256: 'c'.repeat(64) }
const clock = { clock: 'device-monotonic', clockEpoch: 'fixture-boot' }
function started (variant, atMs) {
  return { ...clock, atMs, source: 'os-process-start', cold: true, release: true,
    messages: 10000, deviceSlot: 1, artifactSHA256: fixture[`${variant}SHA256`], datasetSHA256: fixture.datasetSHA256 }
}
function interactive (start, elapsed = 100) {
  return { ...clock, dataState: 'success', navigationSucceeded: true,
    dataReadyAtMs: start + 10, listVisibleAtMs: start + 20, splashHiddenAtMs: start + 30,
    clickStartedAtMs: start + 40, clickCompletedAtMs: start + elapsed }
}
function complete (observer, variant, start, elapsed) {
  observer.started(variant, started(variant, start))
  observer.interactive(variant, interactive(start, elapsed))
  observer.stopped(variant, { ...clock, processExited: true, atMs: start + elapsed + 1 })
}

test('pairs same-run OS-clock durations with alternating order and successful interaction', () => {
  for (const run of [1, 2]) {
    const observer = createColdListPairObservation({ ...fixture, run })
    assert.deepEqual(observer.order(), run === 1 ? ['baseline', 'encrypted'] : ['encrypted', 'baseline'])
    observer.order().forEach((variant, index) => complete(observer, variant, index * 1000, variant === 'encrypted' ? 160 : 100))
    assert.deepEqual(observer.finish(), { run, ok: true, elapsedMs: 160, baselineMs: 100 })
    const result = observer.result()
    result.elapsedMs = 0
    assert.equal(observer.result().elapsedMs, 160)
    assert.throws(() => observer.started('baseline', started('baseline', 3000)), /finished/)
  }
})

test('rejects incomparable artifacts, clock sources, warm starts and device fixtures', () => {
  for (const patch of [
    { source: 'controller-receipt' }, { clock: 'wall-clock' }, { cold: false }, { release: false },
    { messages: 9999 }, { deviceSlot: 2 }, { artifactSHA256: fixture.encryptedSHA256 },
    { datasetSHA256: 'd'.repeat(64) }, { atMs: NaN }, { clockEpoch: '' },
  ]) {
    const observer = createColdListPairObservation({ ...fixture, run: 1 })
    assert.throws(() => observer.started('baseline', { ...started('baseline', 0), ...patch }), /evidence/)
    assert.equal(observer.fail().ok, false)
  }
  assert.throws(() => createColdListPairObservation({ ...fixture, run: 1, baselineSHA256: fixture.encryptedSHA256 }), /fixture/)
})

test('requires successful data, splash exit and a completed click in the same clock domain', () => {
  for (const patch of [
    { dataState: 'error' }, { dataState: 'empty' }, { navigationSucceeded: false },
    { clockEpoch: 'different-boot' }, { dataReadyAtMs: -1 }, { listVisibleAtMs: 5 },
    { splashHiddenAtMs: 80 }, { clickCompletedAtMs: 30 }, { clickStartedAtMs: undefined },
  ]) {
    const observer = createColdListPairObservation({ ...fixture, run: 1 })
    observer.started('baseline', started('baseline', 0))
    assert.throws(() => observer.interactive('baseline', { ...interactive(0), ...patch }), /evidence/)
    assert.equal(observer.finish().ok, false)
  }
})

test('does not launch the other variant before exit or fabricate missing durations', () => {
  const observer = createColdListPairObservation({ ...fixture, run: 1 })
  observer.started('baseline', started('baseline', 0))
  observer.interactive('baseline', interactive(0))
  assert.throws(() => observer.started('encrypted', started('encrypted', 1000)), /evidence/)
  assert.deepEqual(observer.fail(), { run: 1, ok: false, baselineMs: 100 })
  const next = createColdListPairObservation({ ...fixture, run: 2 })
  complete(next, 'encrypted', 1000, 160)
  assert.throws(() => next.started('baseline', started('baseline', 500)), /evidence/)
  assert.equal(next.finish().ok, false)
  const reboot = createColdListPairObservation({ ...fixture, run: 1 })
  complete(reboot, 'baseline', 0, 100)
  assert.throws(() => reboot.started('encrypted', { ...started('encrypted', 1000), clockEpoch: 'new-boot' }), /evidence/)
})

function outputFixture (t) {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'xim-cold-pair-test-'))
  t.after(() => fs.rmSync(parent, { recursive: true, force: true }))
  const directory = path.join(parent, 'evidence')
  return { directory, sourceSHA256: 'd'.repeat(64), platform: 'android', scenario: 'cold-list', coldList: fixture, timeoutMs: 60000 }
}

test('serial collector retains fixed pair provenance and all 100 paired deltas', async t => {
  const options = outputFixture(t)
  const orders = []
  const driver = { async prepare () { return {
    input: {},
    async measure (observer) {
      orders.push(observer.order())
      observer.order().forEach((variant, index) => complete(observer, variant, index * 1000, variant === 'encrypted' ? 160 : 100))
      observer.finish()
    },
    async close () {},
  } } }
  const result = await collectPerformanceSeries({ ...options, driver })
  assert.equal(result.p95Ms, 60)
  assert.equal(result.samples, 100)
  assert.deepEqual(orders[1], ['encrypted', 'baseline'])
  const manifest = JSON.parse(fs.readFileSync(path.join(options.directory, 'manifest.json'), 'utf8'))
  assert.deepEqual(manifest.coldList, fixture)
})

test('collector preserves an incomplete pair and never substitutes zero or starts a replacement run', async t => {
  const options = outputFixture(t)
  let prepares = 0
  const driver = { async prepare () {
    prepares++
    return { input: {}, async measure (observer) { complete(observer, 'baseline', 0, 100) }, async close () {} }
  } }
  await assert.rejects(collectPerformanceSeries({ ...options, driver }), /incomplete/)
  assert.equal(prepares, 1)
  assert.equal(fs.existsSync(path.join(options.directory, 'measurement.json')), false)
  const events = fs.readFileSync(path.join(options.directory, 'events.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line))
  assert.deepEqual(events.find(event => event.phase === 'sample').sample, { run: 1, ok: false, baselineMs: 100 })
})
