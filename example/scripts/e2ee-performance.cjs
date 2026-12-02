const SCENARIOS = Object.freeze({
  'text-encrypt': { limitMs: 10, context: { platform: 'android', messages: 1 } },
  'text-decrypt': { limitMs: 10, context: { platform: 'android', messages: 1 } },
  'cold-list': { limitMs: 200, context: { messages: 10000 } },
  'group-add': { limitMs: 2000, context: { members: 100, devices: 300 } },
  'large-commit': { limitMs: 1000, context: { devices: 1000 } },
  'offline-catchup': { limitMs: 30000, context: { commits: 1000 } },
  'backup-rekey': { limitMs: 60000, context: { messages: 10000, network: 'wifi' } },
})
const SAMPLE_COUNT = 100

function object (value, fields) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join(',') === [...fields].sort().join(',')
}

function duration (value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

function count (value) {
  return Number.isSafeInteger(value) && value >= 0
}

// Nearest-rank: the 95th of exactly 100 observations. Never trim slow runs,
// pool different devices or discard failed attempts before calculating P95.
function distribution (values) {
  const sorted = [...values].sort((left, right) => left - right)
  return {
    p50Ms: sorted[Math.ceil(sorted.length * 0.5) - 1],
    p95Ms: sorted[Math.ceil(sorted.length * 0.95) - 1],
    maxMs: sorted.at(-1),
  }
}

function sampleFields (scenario) {
  const fields = ['run', 'elapsedMs', 'ok']
  if (scenario === 'cold-list') {
    fields.push('baselineMs')
  }
  if (scenario === 'group-add') {
    fields.push('onlineDevices', 'advancedDevices')
  }
  if (scenario === 'large-commit') {
    fields.push('commitBytes')
  }
  if (scenario === 'backup-rekey') {
    fields.push('messagingResponsive')
  }
  return fields
}

function validSample (scenario, sample, run) {
  if (!object(sample, sampleFields(scenario)) || sample.run !== run
    || !duration(sample.elapsedMs) || typeof sample.ok !== 'boolean') {
    return false
  }
  if (scenario === 'cold-list' && !duration(sample.baselineMs)) {
    return false
  }
  if (scenario === 'group-add' && (!count(sample.onlineDevices) || sample.onlineDevices < 1
    || sample.onlineDevices > 310 || !count(sample.advancedDevices)
    || sample.advancedDevices > sample.onlineDevices)) {
    return false
  }
  if (scenario === 'large-commit' && !count(sample.commitBytes)) {
    return false
  }
  if (scenario === 'backup-rekey' && typeof sample.messagingResponsive !== 'boolean') {
    return false
  }
  return true
}

function contextMatches (scenario, context) {
  const required = SCENARIOS[scenario].context
  return object(context, Object.keys(required))
    && Object.entries(required).every(([key, value]) => context[key] === value)
}

function evaluateSeries (series) {
  if (!object(series, ['scenario', 'context', 'samples'])
    || !Object.hasOwn(SCENARIOS, series.scenario)) {
    throw new Error('Invalid E2EE performance series')
  }
  const { scenario, context, samples } = series
  if (!contextMatches(scenario, context) || !Array.isArray(samples)
    || samples.length !== SAMPLE_COUNT
    || !samples.every((sample, index) => validSample(scenario, sample, index + 1))) {
    throw new Error(`Invalid E2EE performance samples: ${scenario}`)
  }
  const failed = samples.filter(sample => !sample.ok).length
  const values = samples.map(sample => scenario === 'cold-list'
    ? sample.elapsedMs - sample.baselineMs : sample.elapsedMs)
  const summary = distribution(values)
  let correctnessFailures = 0
  let maxCommitBytes
  if (scenario === 'group-add') {
    correctnessFailures = samples.filter(sample => sample.advancedDevices !== sample.onlineDevices).length
  }
  if (scenario === 'large-commit') {
    maxCommitBytes = Math.max(...samples.map(sample => sample.commitBytes))
    correctnessFailures = samples.filter(sample => sample.commitBytes === 0 || sample.commitBytes > 256 * 1024).length
  }
  if (scenario === 'backup-rekey') {
    correctnessFailures = samples.filter(sample => !sample.messagingResponsive).length
  }
  const limitMs = SCENARIOS[scenario].limitMs
  return {
    scenario,
    samples: SAMPLE_COUNT,
    failed,
    correctnessFailures,
    ...summary,
    limitMs,
    ...(maxCommitBytes === undefined ? {} : { maxCommitBytes }),
    timingPassed: failed === 0 && correctnessFailures === 0 && summary.p95Ms <= limitMs,
  }
}

// The report deliberately says "timingPassed", not "accepted". Measurement
// provenance, scenario correctness and platform/security acceptance are separate.
function evaluatePerformance (input) {
  if (!object(input, ['schema', 'series']) || input.schema !== 1 || !Array.isArray(input.series)) {
    throw new Error('Invalid E2EE performance input')
  }
  const seen = new Set()
  const results = input.series.map(series => {
    const result = evaluateSeries(series)
    if (seen.has(result.scenario)) {
      throw new Error('Duplicate E2EE performance series')
    }
    seen.add(result.scenario)
    return result
  })
  const missing = Object.keys(SCENARIOS).filter(scenario => !seen.has(scenario))
  return { missing, results, timingPassed: missing.length === 0 && results.every(result => result.timingPassed) }
}

module.exports = { evaluatePerformance, evaluateSeries }
