const { performance } = require('node:perf_hooks')

function integer (value, minimum, maximum) {
  return Number.isSafeInteger(value) && value >= minimum && value <= maximum
}

function epoch (value) {
  if (typeof value !== 'string' || !/^(0|[1-9][0-9]{0,19})$/.test(value))
    throw new Error('Invalid QA epoch')
  const parsed = BigInt(value)
  if (parsed > 18446744073709551615n)
    throw new Error('Invalid QA epoch')
  return parsed
}

// The QA controller owns this clock. Remote device timestamps cannot enter a
// sample. No application, credentials, network requests or timers are created.
function observation (run, clock) {
  if (!integer(run, 1, 100))
    throw new Error('Invalid QA run')
  let last
  let invalid = false
  let terminal
  const now = () => {
    let value
    try {
      value = clock()
    } catch {
      invalid = true
      throw new Error('QA clock unavailable')
    }
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || (last !== undefined && value < last)) {
      invalid = true
      throw new Error('Invalid QA clock')
    }
    last = value
    return value
  }
  const started = now()
  return {
    check (condition) {
      if (terminal)
        throw new Error('QA sample already finished')
      if (!condition) {
        invalid = true
        throw new Error('Invalid QA completion evidence')
      }
    },
    now,
    result: () => terminal && { ...terminal },
    finish (complete, fields, completedAt) {
      if (terminal)
        return { ...terminal }
      const ended = completedAt === undefined ? now() : completedAt
      terminal = { run, elapsedMs: ended - started, ok: complete && !invalid, ...fields }
      return { ...terminal }
    },
  }
}

/** Construct immediately before the QA action, after freezing the online target
 * set. Slots are ephemeral QA ordinals, never real user or device identifiers.
 */
function createGroupAddObservation (input, clock = () => performance.now()) {
  const { run, membersBefore, devicesBefore, addedDevices, generation, previousEpoch, onlineSlots } = input
  if (membersBefore !== 99 || devicesBefore !== 300 || !integer(addedDevices, 1, 10)
    || !integer(generation, 1, Number.MAX_SAFE_INTEGER) || !Array.isArray(onlineSlots)
    || onlineSlots.length < 1 || onlineSlots.length > devicesBefore + addedDevices
    || !onlineSlots.every(slot => integer(slot, 1, devicesBefore + addedDevices))
    || new Set(onlineSlots).size !== onlineSlots.length)
    throw new Error('Invalid QA group fixture')
  const before = epoch(previousEpoch)
  const expected = new Set(onlineSlots)
  const advanced = new Set()
  const sample = observation(run, clock)
  let committedEpoch
  let completedAt
  const fields = () => ({ onlineDevices: expected.size, advancedDevices: advanced.size })
  return {
    result: sample.result,
    published (value) {
      let candidate
      try {
        candidate = epoch(value?.epoch)
      } catch {
        sample.check(false)
      }
      sample.check(committedEpoch === undefined && value?.generation === generation && candidate === before + 1n)
      committedEpoch = candidate
    },
    acknowledge (slot, value) {
      sample.check(expected.has(slot) && committedEpoch !== undefined
        && value?.generation === generation && value?.epoch === String(committedEpoch)
        && value?.durable === true && value?.canSend === true && value?.canReceive === true)
      if (advanced.has(slot))
        return false
      const at = sample.now()
      advanced.add(slot)
      if (advanced.size === expected.size)
        completedAt = at
      return true
    },
    finish () {
      return sample.finish(committedEpoch !== undefined && advanced.size === expected.size, fields(), completedAt)
    },
    fail () {
      return sample.finish(false, fields())
    },
  }
}

/** The driver must freeze a 1000-commit backlog before constructing the clock;
 * completed evidence comes after network catch-up and fresh bidirectional probes.
 */
function createOfflineCatchupObservation (input, clock = () => performance.now()) {
  if (input.pendingCommits !== 1000)
    throw new Error('Invalid QA catch-up fixture')
  const sample = observation(input.run, clock)
  return {
    result: sample.result,
    complete (value) {
      sample.check(value?.appliedCommits === 1000 && value?.pendingCommits === 0
        && value?.durable === true && value?.canSend === true && value?.canReceive === true)
      return sample.finish(true, {})
    },
    fail () {
      return sample.finish(false, {})
    },
  }
}

/** This clock begins before the user's rotation action, not at the first
 * automatic batch. The driver separately monitors messaging over the full span.
 */
function createBackupRekeyObservation (input, clock = () => performance.now()) {
  if (input.messages !== 10000 || input.network !== 'wifi'
    || !integer(input.keyVersion, 1, Number.MAX_SAFE_INTEGER - 1))
    throw new Error('Invalid QA rekey fixture')
  const sample = observation(input.run, clock)
  const target = input.keyVersion + 1
  let published = false
  return {
    result: sample.result,
    published (value) {
      sample.check(!published && value?.keyVersion === target)
      published = true
    },
    complete (value) {
      sample.check(published && value?.keyVersion === target && value?.coveredMessages === 10000
        && value?.pendingChunks === 0 && value?.cleanupPending === false)
      const messaging = value.messaging
      sample.check(messaging && integer(messaging.sent, 0, Number.MAX_SAFE_INTEGER)
        && integer(messaging.received, 0, Number.MAX_SAFE_INTEGER)
        && integer(messaging.failures, 0, Number.MAX_SAFE_INTEGER)
        && typeof messaging.responsive === 'boolean'
        && typeof messaging.observedFromStart === 'boolean'
        && typeof messaging.observedThroughCompletion === 'boolean')
      const responsive = messaging.sent > 0 && messaging.received > 0 && messaging.failures === 0
        && messaging.responsive && messaging.observedFromStart && messaging.observedThroughCompletion
      return sample.finish(true, { messagingResponsive: responsive })
    },
    fail () {
      return sample.finish(false, { messagingResponsive: false })
    },
  }
}

module.exports = { createBackupRekeyObservation, createGroupAddObservation, createOfflineCatchupObservation }
