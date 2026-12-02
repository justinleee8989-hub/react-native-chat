const assert = require('node:assert/strict')
const test = require('node:test')
const { evaluatePerformance, evaluateSeries } = require('./e2ee-performance.cjs')

function fixture (scenario = 'text-encrypt') {
  const contexts = {
    'text-encrypt': { platform: 'android', messages: 1 },
    'text-decrypt': { platform: 'android', messages: 1 },
    'cold-list': { messages: 10000 },
    'group-add': { members: 100, devices: 300 },
    'large-commit': { devices: 1000 },
    'offline-catchup': { commits: 1000 },
    'backup-rekey': { messages: 10000, network: 'wifi' },
  }
  const samples = Array.from({ length: 100 }, (_, index) => {
    const sample = { run: index + 1, elapsedMs: 1, ok: true }
    if (scenario === 'cold-list') {
      sample.baselineMs = 1
    }
    if (scenario === 'group-add') {
      sample.onlineDevices = 301
      sample.advancedDevices = 301
    }
    if (scenario === 'large-commit') {
      sample.commitBytes = 256 * 1024
    }
    if (scenario === 'backup-rekey') {
      sample.messagingResponsive = true
    }
    return sample
  })
  return { scenario, context: contexts[scenario], samples }
}

test('P95 uses the 95th ordered observation, with no trimming or input mutation', () => {
  const series = fixture()
  series.samples.forEach((sample, index) => { sample.elapsedMs = 100 - index })
  const before = structuredClone(series)
  const result = evaluateSeries(series)
  assert.equal(result.p50Ms, 50)
  assert.equal(result.p95Ms, 95)
  assert.equal(result.maxMs, 100)
  assert.equal(result.timingPassed, false)
  assert.deepEqual(series, before)
})

test('the exact design threshold passes, one excess at rank 95 fails', () => {
  const series = fixture()
  series.samples.forEach(sample => { sample.elapsedMs = 10 })
  assert.equal(evaluateSeries(series).timingPassed, true)
  series.samples.slice(94).forEach(sample => { sample.elapsedMs = 10.01 })
  assert.equal(evaluateSeries(series).timingPassed, false)
})

test('failures are counted even when P95 duration is below the threshold', () => {
  const series = fixture()
  series.samples[99].ok = false
  const result = evaluateSeries(series)
  assert.equal(result.failed, 1)
  assert.equal(result.timingPassed, false)
})

test('cold startup uses paired same-run delta, not the difference of two P95 values', () => {
  const series = fixture('cold-list')
  series.samples.forEach((sample, index) => {
    sample.baselineMs = index < 50 ? 300 : 1000
    sample.elapsedMs = sample.baselineMs + 200
  })
  assert.equal(evaluateSeries(series).p95Ms, 200)
  assert.equal(evaluateSeries(series).timingPassed, true)
  series.samples.forEach(sample => { sample.elapsedMs = 0 })
  assert.equal(evaluateSeries(series).p95Ms, -300)
})

test('all online devices must advance and every commit must respect the size cap', () => {
  const group = fixture('group-add')
  group.samples[99].advancedDevices--
  assert.equal(evaluateSeries(group).timingPassed, false)
  const commit = fixture('large-commit')
  assert.equal(evaluateSeries(commit).timingPassed, true)
  commit.samples[99].commitBytes++
  assert.equal(evaluateSeries(commit).timingPassed, false)
  assert.equal(evaluateSeries(commit).maxCommitBytes, 256 * 1024 + 1)
})

test('backup timing cannot pass when concurrent messaging stalls', () => {
  const series = fixture('backup-rekey')
  series.samples[0].messagingResponsive = false
  assert.equal(evaluateSeries(series).timingPassed, false)
})

test('missing, duplicated, misnumbered, extra and malformed observations are not accepted', () => {
  for (const change of [
    series => { series.samples.pop() },
    series => { series.samples.push({ ...series.samples[0] }) },
    series => { series.samples[1].run = 1 },
    series => { series.samples[0].elapsedMs = NaN },
    series => { series.samples[0].elapsedMs = Infinity },
    series => { series.samples[0].elapsedMs = -1 },
    series => { series.samples[0].ok = 'true' },
    series => { series.samples[0].plaintext = 'must not be accepted' },
    series => { series.context.platform = 'ios' },
    series => { series.scenario = '__proto__' },
  ]) {
    const series = fixture()
    change(series)
    assert.throws(() => evaluateSeries(series))
  }
})

test('partial reports stay incomplete and require encryption and decryption separately', () => {
  const partial = evaluatePerformance({ schema: 1, series: [fixture()] })
  assert.equal(partial.timingPassed, false)
  assert.ok(partial.missing.includes('text-decrypt'))
  assert.throws(() => evaluatePerformance({ schema: 1, series: [fixture(), fixture()] }))
  const series = ['text-encrypt', 'text-decrypt', 'cold-list', 'group-add',
    'large-commit', 'offline-catchup', 'backup-rekey'].map(scenario => fixture(scenario))
  assert.equal(evaluatePerformance({ schema: 1, series }).timingPassed, true)
})
