const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
// Each test represents an independent collector process. Never reload the
// module in production to bypass the retained cleanup guard.
function collector () {
  const filename = require.resolve('./e2ee-performance-runner.cjs')
  delete require.cache[filename]
  return require(filename).collectPerformanceSeries
}

const completed = { appliedCommits: 1000, pendingCommits: 0, durable: true, canSend: true, canReceive: true }
function fixture (t) {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'xim-qa-collector-test-'))
  t.after(() => fs.rmSync(parent, { recursive: true, force: true }))
  const directory = path.join(parent, 'run')
  const options = { directory, sourceSHA256: 'a'.repeat(64), platform: 'web', scenario: 'offline-catchup', timeoutMs: 60000 }
  const read = name => JSON.parse(fs.readFileSync(path.join(directory, name), 'utf8'))
  const events = () => fs.readFileSync(path.join(directory, 'events.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line))
  return { directory, options, read, events }
}

function driver (trace) {
  return { async prepare ({ run }) {
    trace.push(`prepare:${run}`)
    return {
      input: { pendingCommits: 1000 },
      async measure (observer) { trace.push(`measure:${run}`); observer.complete(completed) },
      async close () { await Promise.resolve(); trace.push(`close:${run}`) },
    }
  } }
}

test('collects exactly 100 serial observations and drains each fixture before the next preparation', async t => {
  const collectPerformanceSeries = collector()
  const f = fixture(t)
  const trace = []
  const result = await collectPerformanceSeries({ ...f.options, driver: driver(trace) })
  assert.equal(result.samples, 100)
  assert.deepEqual(trace, Array.from({ length: 100 }, (_, index) => [`prepare:${index + 1}`, `measure:${index + 1}`, `close:${index + 1}`]).flat())
  assert.equal(f.read('status.json').state, 'complete')
  assert.equal(f.read('measurement.json').series[0].samples.length, 100)
  assert.equal(f.events().filter(event => event.phase === 'sample').length, 100)
})

test('failed observations are retained without replacement, arbitrary errors or success output', async t => {
  const collectPerformanceSeries = collector()
  const f = fixture(t)
  const trace = []
  const adapter = driver(trace)
  const prepare = adapter.prepare
  adapter.prepare = async options => {
    const current = await prepare(options)
    if (options.run === 2)
      current.measure = async () => { throw new Error('sensitive-fixture-error') }
    return current
  }
  await assert.rejects(collectPerformanceSeries({ ...f.options, driver: adapter }), /incomplete/)
  assert.ok(trace.includes('close:2'))
  assert.ok(!trace.includes('prepare:3'))
  const samples = f.events().filter(event => event.phase === 'sample')
  assert.equal(samples.length, 2)
  assert.equal(samples[1].sample.ok, false)
  assert.equal(f.read('status.json').state, 'incomplete')
  assert.equal(fs.existsSync(path.join(f.directory, 'measurement.json')), false)
  assert.ok(!fs.readFileSync(path.join(f.directory, 'events.jsonl'), 'utf8').includes('sensitive-fixture-error'))
})

test('preparation and fixture cleanup failures leave an incomplete series', async t => {
  for (const stage of ['prepare', 'close']) {
    const collectPerformanceSeries = collector()
    const f = fixture(t)
    const trace = []
    const adapter = driver(trace)
    const prepare = adapter.prepare
    adapter.prepare = async options => {
      if (stage === 'prepare')
        throw new Error('private-fixture-state')
      const current = await prepare(options)
      current.close = async () => { throw new Error('private-fixture-state') }
      return current
    }
    await assert.rejects(collectPerformanceSeries({ ...f.options, driver: adapter }), /incomplete/)
    assert.equal(f.read('status.json').state, 'incomplete')
    assert.equal(f.events().find(event => event.phase === 'failed').stage, stage)
    assert.equal(fs.existsSync(path.join(f.directory, 'measurement.json')), false)
    assert.equal(f.read('status.json').cleanup, 'unconfirmed')
    const later = `${f.directory}-later`
    const laterTrace = []
    await assert.rejects(collectPerformanceSeries({ ...f.options, directory: later, driver: driver(laterTrace) }), /cleanup unconfirmed/)
    assert.deepEqual(laterTrace, [])
    assert.equal(fs.existsSync(later), false)
  }
})

test('timeout saves a deadline and waits for adapter settlement instead of starting another run', async t => {
  const collectPerformanceSeries = collector()
  const f = fixture(t)
  let release
  let aborted
  let closed = false
  const blocked = new Promise(resolve => { release = resolve })
  const sawAbort = new Promise(resolve => { aborted = resolve })
  const adapter = { async prepare ({ signal }) {
    if (signal.aborted)
      aborted()
    else
      signal.addEventListener('abort', aborted, { once: true })
    await blocked
    return {
      input: { pendingCommits: 1000 },
      async measure () { assert.fail('timed-out preparation cannot start measurement') },
      async close () { closed = true },
    }
  } }
  const pending = collectPerformanceSeries({ ...f.options, timeoutMs: 10, driver: adapter })
  const rejected = assert.rejects(pending, /incomplete/)
  await sawAbort
  assert.equal(closed, false)
  assert.equal(f.events().filter(event => event.phase === 'start').length, 1)
  assert.equal(f.events().filter(event => event.phase === 'deadline').length, 1)
  await assert.rejects(collectPerformanceSeries({ ...f.options, directory: `${f.directory}-other`, driver: driver([]) }), /overlapping/)
  release()
  await rejected
  assert.equal(closed, true)
  assert.equal(f.read('status.json').state, 'incomplete')
})

test('existing QA folders are never reused or cleared', async t => {
  const collectPerformanceSeries = collector()
  const f = fixture(t)
  fs.mkdirSync(f.directory)
  fs.writeFileSync(path.join(f.directory, 'retained'), 'existing evidence')
  await assert.rejects(collectPerformanceSeries({ ...f.options, driver: driver([]) }), /incomplete/)
  assert.deepEqual(fs.readdirSync(f.directory), ['retained'])
})

test('a fixture without cleanup cannot release the collector for another series', async t => {
  const collectPerformanceSeries = collector()
  const f = fixture(t)
  const adapter = { async prepare () {
    return { input: { pendingCommits: 1000 }, async measure () { assert.fail('invalid fixture') } }
  } }
  await assert.rejects(collectPerformanceSeries({ ...f.options, driver: adapter }), /incomplete/)
  assert.equal(f.read('status.json').cleanup, 'unconfirmed')
  const later = `${f.directory}-later`
  await assert.rejects(collectPerformanceSeries({ ...f.options, directory: later, driver: driver([]) }), /cleanup unconfirmed/)
  assert.equal(fs.existsSync(later), false)
})

test('a failed measurement permits another series only after cleanup settles', async t => {
  const collectPerformanceSeries = collector()
  const f = fixture(t)
  let closed = false
  const adapter = { async prepare () {
    return {
      input: { pendingCommits: 1000 },
      async measure () { throw new Error('observation failed') },
      async close () { closed = true },
    }
  } }
  await assert.rejects(collectPerformanceSeries({ ...f.options, driver: adapter }), /incomplete/)
  assert.equal(closed, true)
  assert.equal(f.read('status.json').cleanup, 'confirmed')
  const trace = []
  const result = await collectPerformanceSeries({ ...f.options, directory: `${f.directory}-later`, driver: driver(trace) })
  assert.equal(result.samples, 100)
  assert.equal(trace[0], 'prepare:1')
})

test('cleanup uncertainty remains latched when its status cannot be written', async t => {
  const collectPerformanceSeries = collector()
  const f = fixture(t)
  const adapter = { async prepare () {
    return {
      input: { pendingCommits: 1000 },
      async measure (observer) { observer.complete(completed) },
      async close () {
        fs.mkdirSync(path.join(f.directory, 'status.json'))
        throw new Error('cleanup receipt lost')
      },
    }
  } }
  await assert.rejects(collectPerformanceSeries({ ...f.options, driver: adapter }), /incomplete/)
  assert.equal(fs.existsSync(path.join(f.directory, 'measurement.json')), false)
  const later = `${f.directory}-later`
  await assert.rejects(collectPerformanceSeries({ ...f.options, directory: later, driver: driver([]) }), /cleanup unconfirmed/)
  assert.equal(fs.existsSync(later), false)
})
