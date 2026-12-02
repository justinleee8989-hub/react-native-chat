function timestamp (value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

function validColdListFixture (input) {
  return input && Number.isSafeInteger(input.deviceSlot) && input.deviceSlot >= 1 && input.deviceSlot <= 32
    && ['encryptedSHA256', 'baselineSHA256', 'datasetSHA256'].every(key => typeof input[key] === 'string' && /^[a-f0-9]{64}$/.test(input[key]))
    && input.encryptedSHA256 !== input.baselineSHA256
}

// Device timestamps must come from one OS monotonic clock. Controller receipt
// time and markReady are deliberately not accepted as launch/ready evidence.
// This passive observer cannot attest the adapter's artifacts or device proofs.
function createColdListPairObservation (input) {
  if (!validColdListFixture(input) || input.messages !== 10000 || !Number.isSafeInteger(input.run) || input.run < 1 || input.run > 100)
    throw new Error('Invalid QA cold-list fixture')
  const { run, deviceSlot, datasetSHA256, encryptedSHA256, baselineSHA256 } = input
  const artifacts = { encrypted: encryptedSHA256, baseline: baselineSHA256 }
  const order = run % 2 ? ['baseline', 'encrypted'] : ['encrypted', 'baseline']
  const durations = {}
  let index = 0
  let active
  let clockEpoch
  let lastStop
  let invalid = false
  let terminal
  const check = condition => {
    if (terminal)
      throw new Error('QA sample already finished')
    if (!condition) {
      invalid = true
      throw new Error('Invalid QA cold-list evidence')
    }
  }
  const finish = success => {
    if (!terminal) {
      terminal = { run, ok: success && !invalid,
        ...(durations.encrypted === undefined ? {} : { elapsedMs: durations.encrypted }),
        ...(durations.baseline === undefined ? {} : { baselineMs: durations.baseline }) }
    }
    return { ...terminal }
  }
  return {
    order: () => [...order],
    result: () => terminal && { ...terminal },
    started (variant, evidence) {
      check(index < 2 && variant === order[index] && !active
        && evidence?.source === 'os-process-start' && evidence?.clock === 'device-monotonic'
        && typeof evidence.clockEpoch === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(evidence.clockEpoch)
        && (clockEpoch === undefined || evidence.clockEpoch === clockEpoch)
        && timestamp(evidence.atMs) && (lastStop === undefined || evidence.atMs >= lastStop)
        && evidence.cold === true && evidence.release === true && evidence.messages === 10000
        && evidence.deviceSlot === deviceSlot && evidence.datasetSHA256 === datasetSHA256
        && evidence.artifactSHA256 === artifacts[variant])
      clockEpoch = evidence.clockEpoch
      active = { variant, start: evidence.atMs }
    },
    interactive (variant, evidence) {
      check(active !== undefined && active.variant === variant && active.completedAt === undefined
        && evidence?.clockEpoch === clockEpoch && evidence?.clock === 'device-monotonic'
        && evidence?.dataState === 'success' && evidence?.navigationSucceeded === true
        && ['dataReadyAtMs', 'listVisibleAtMs', 'splashHiddenAtMs', 'clickStartedAtMs', 'clickCompletedAtMs'].every(key => timestamp(evidence[key])))
      check(evidence.dataReadyAtMs >= active.start && evidence.listVisibleAtMs >= evidence.dataReadyAtMs
        && evidence.splashHiddenAtMs >= active.start
        && evidence.clickStartedAtMs >= Math.max(evidence.listVisibleAtMs, evidence.splashHiddenAtMs)
        && evidence.clickCompletedAtMs >= evidence.clickStartedAtMs)
      active.completedAt = evidence.clickCompletedAtMs
      durations[variant] = active.completedAt - active.start
    },
    stopped (variant, evidence) {
      check(active?.variant === variant && active?.completedAt !== undefined
        && evidence?.processExited === true && evidence?.clock === 'device-monotonic'
        && evidence?.clockEpoch === clockEpoch && timestamp(evidence?.atMs) && evidence.atMs >= active.completedAt)
      lastStop = evidence.atMs
      active = undefined
      index++
    },
    finish () {
      return finish(index === 2 && !active)
    },
    fail () {
      return finish(false)
    },
  }
}

module.exports = { createColdListPairObservation, validColdListFixture }
