const fs = require('node:fs')
const path = require('node:path')
const { performance } = require('node:perf_hooks')
const { evaluateSeries } = require('./e2ee-performance.cjs')
const { createColdListPairObservation, validColdListFixture } = require('./e2ee-performance-cold-list.cjs')
const { createBackupRekeyObservation, createGroupAddObservation, createOfflineCatchupObservation } = require('./e2ee-performance-observation.cjs')

const scenarios = {
  'cold-list': { context: { messages: 10000 }, create: createColdListPairObservation },
  'group-add': { context: { members: 100, devices: 300 }, create: createGroupAddObservation },
  'offline-catchup': { context: { commits: 1000 }, create: createOfflineCatchupObservation },
  'backup-rekey': { context: { messages: 10000, network: 'wifi' }, create: createBackupRekeyObservation },
}
let running = false
let inspectionRequired = false

function output (directory, name, value) {
  const file = fs.openSync(path.join(directory, name), 'wx', 0o600)
  try {
    fs.writeFileSync(file, `${JSON.stringify(value)}\n`)
    fs.fsyncSync(file)
  } finally {
    fs.closeSync(file)
  }
}

function usable (sample, scenario) {
  return sample?.ok === true
    && (scenario !== 'group-add' || sample.onlineDevices === sample.advancedDevices)
    && (scenario !== 'backup-rekey' || sample.messagingResponsive === true)
}

// An adapter owns its isolated QA devices and must settle prepare/measure/close
// after abort. A timeout never races a still-running adapter into the next run.
// No dynamic module loading, app launch, credentials or shell commands live here.
async function collectPerformanceSeries (options) {
  const { directory, sourceSHA256, platform, scenario, driver, coldList, timeoutMs = 300000 } = options
  if (inspectionRequired)
    throw new Error('QA cleanup unconfirmed; inspect owned resources before a new collector process')
  if ((scenario === 'cold-list' && !validColdListFixture(coldList)) || running || !Object.hasOwn(scenarios, scenario) || typeof directory !== 'string' || !path.isAbsolute(directory)
    || typeof sourceSHA256 !== 'string' || !/^[a-f0-9]{64}$/.test(sourceSHA256)
    || !['android', 'ios', 'web', 'macos'].includes(platform) || typeof driver?.prepare !== 'function'
    || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 3600000)
    throw new Error('Invalid or overlapping QA series')
  const coldFixture = scenario === 'cold-list' ? {
    deviceSlot: coldList.deviceSlot, encryptedSHA256: coldList.encryptedSHA256,
    baselineSHA256: coldList.baselineSHA256, datasetSHA256: coldList.datasetSHA256, messages: 10000,
  } : undefined
  running = true
  let journal
  let created = false
  let recorded = 0
  let cleanupConfirmed = true
  const samples = []
  const spec = scenarios[scenario]
  const append = value => {
    fs.writeFileSync(journal, `${JSON.stringify(value)}\n`)
    fs.fsyncSync(journal)
  }
  try {
    // Never reuse, clear or recursively create an app or previous result folder.
    fs.mkdirSync(directory, { mode: 0o700 })
    created = true
    output(directory, 'manifest.json', { schema: 1, sourceSHA256, platform, scenario, context: spec.context, samples: 100, timeoutMs, ...(coldFixture ? { coldList: coldFixture } : {}) })
    journal = fs.openSync(path.join(directory, 'events.jsonl'), 'wx', 0o600)
    for (let run = 1; run <= 100; run++) {
      const controller = new AbortController()
      let timedOut = false
      let timedOutWriteFailed = false
      let fixture
      let observer
      let sample
      let failure
      let stage = 'prepare'
      append({ run, phase: 'start' })
      const startedAt = performance.now()
      const expire = () => {
        if (timedOut)
          return
        timedOut = true
        try {
          append({ run, phase: 'deadline' })
        } catch {
          timedOutWriteFailed = true
        }
        controller.abort()
      }
      const checkDeadline = () => {
        if (performance.now() - startedAt >= timeoutMs)
          expire()
      }
      const timer = setTimeout(expire, timeoutMs)
      try {
        // A rejected prepare cannot prove that partially created external
        // resources stopped. Only a settled close confirms this to the runner.
        cleanupConfirmed = false
        fixture = await driver.prepare({ run, scenario, signal: controller.signal })
        checkDeadline()
        if (timedOut || !fixture || typeof fixture.measure !== 'function' || typeof fixture.close !== 'function')
          throw new Error('QA preparation incomplete')
        append({ run, phase: 'prepared' })
        stage = 'measure'
        observer = spec.create({ ...fixture.input, ...coldFixture, run })
        await fixture.measure(observer, controller.signal)
        checkDeadline()
        sample = observer.result() ?? (observer.finish ? observer.finish() : observer.fail())
        if (timedOut || !usable(sample, scenario))
          throw new Error('QA observation incomplete')
      } catch {
        controller.abort()
        failure = stage
        if (observer) {
          try {
            sample = observer.result() ?? observer.fail()
          } catch {
            // Invalid clocks leave an explicitly incomplete run, never zero ms.
          }
        }
      } finally {
        stage = 'close'
        try {
          if (typeof fixture?.close === 'function') {
            await fixture.close(controller.signal)
            cleanupConfirmed = true
          }
        } catch {
          failure ??= 'close'
        }
        clearTimeout(timer)
        checkDeadline()
      }
      if (sample) {
        append({ run, phase: 'sample', sample })
        recorded++
      }
      if (timedOut || timedOutWriteFailed || failure) {
        append({ run, phase: 'failed', stage: failure ?? 'close', timedOut })
        throw new Error('QA run failed')
      }
      samples.push(sample)
      append({ run, phase: 'complete' })
    }
    const series = { scenario, context: spec.context, samples }
    const result = evaluateSeries(series)
    output(directory, 'measurement.json', { schema: 1, series: [series] })
    output(directory, 'status.json', { state: 'complete', samples: recorded, timingPassed: result.timingPassed })
    return result
  } catch {
    if (created) {
      try {
        output(directory, 'status.json', { state: 'incomplete', samples: recorded, cleanup: cleanupConfirmed ? 'confirmed' : 'unconfirmed' })
      } catch {
        // Missing status is incomplete too. Never overwrite a prior result.
      }
    }
    throw new Error('QA collection incomplete; retain its evidence directory')
  } finally {
    try {
      if (journal !== undefined)
        fs.closeSync(journal)
    } finally {
      // Keep this process blocked even if writing the status itself failed.
      // Starting a fresh process still requires inspecting owned QA resources;
      // the in-memory guard cannot enforce machine-wide serialization.
      if (!cleanupConfirmed)
        inspectionRequired = true
      running = false
    }
  }
}

module.exports = { collectPerformanceSeries }
