const crypto = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { captureAndroidStartup } = require('./e2ee-android-startup-capture.cjs')
const { createAndroidStartupProcess } = require('./e2ee-android-startup-process.cjs')
const { openFirstAndroidChat, waitForPoll } = require('./e2ee-android-startup-ui.cjs')
const { adbTransport, readJSON, save, shell, shellQuote } = require('./e2ee-android-transport.cjs')

const machineLock = path.join(os.tmpdir(), 'xim-e2ee-android-qa.lock')
const deviceLock = '/data/local/tmp/xim-e2ee-qa.lock'
const hash = value => crypto.createHash('sha256').update(value).digest('hex')
const sha256 = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)

async function installedAPK (read, packageName, expected) {
  const paths = (await read(shell('pm', 'path', packageName))).trim().split('\n')
  if (paths.length !== 1 || !/^package:\/data\/app\/[a-zA-Z0-9_+=./~-]+\/base\.apk$/.test(paths[0]))
    throw new Error('Startup QA requires a single installed base APK')
  const file = paths[0].slice('package:'.length)
  const result = (await read(shell('sha256sum', file))).trim()
  if (result !== `${expected}  ${file}` && result !== `${expected} *${file}`)
    throw new Error('Installed QA APK differs from the requested artifact')
}

function correlate (trace, launched, observed) {
  const required = ['home-data-layout', 'startup-cover-hidden-commit', 'native-splash-hide-requested',
    'chat-press', 'chat-route-commit', 'chat-layout', 'chat-transition-end']
  if (trace.bootSHA256 !== hash(launched.boot) || trace.processID !== launched.pid
    || !trace.nativeClockAvailable || trace.invalidated || !Array.isArray(trace.records))
    throw new Error('Startup trace does not identify the launched process')
  const byPhase = new Map(trace.records.map(record => [record.milestone.phase, record]))
  if (!required.every(phase => byPhase.has(phase))) return false
  const press = byPhase.get('chat-press').milestone.atMs
  if (required.slice(0, 3).some(phase => byPhase.get(phase).milestone.atMs > press)
    || required.slice(4).some(phase => byPhase.get(phase).milestone.atMs < press)
    || trace.records.some(({ native }) => native.debuggable !== false
      || native.processStartedAtMs < launched.before.lowerMs
      || native.processStartedAtMs >= launched.observed.upperMs
      || native.sampledAtMs >= observed.observed.upperMs))
    throw new Error('Startup trace is not a release cold-launch observation')
  return true
}

// One owned cold-launch observation, not a cold-list performance sample. Only
// invoke after the verification window opens, on an isolated QA app/device.
async function runAndroidStartup (options, dependencies = {}) {
  if (!options || options.isolatedQA !== true
    || !['adb', 'directory'].every(key => typeof options[key] === 'string' && path.isAbsolute(options[key]))
    || typeof options.serial !== 'string' || !/^[a-zA-Z0-9_.:-]{1,128}$/.test(options.serial)
    || !sha256(options.apkSHA256) || !sha256(options.sourceSHA256))
    throw new Error('Invalid Android startup runner options')
  // Snapshot caller-owned inputs before the first asynchronous command.
  options = { ...options }
  const run = dependencies.run ?? adbTransport(options.adb, options.serial)
  const lock = dependencies.lock ?? machineLock
  const deviceToken = `${deviceLock}/startup-${crypto.randomUUID()}`
  const app = createAndroidStartupProcess({ ...options, run })
  const read = async args => {
    const result = await run(args)
    if (result.code !== 0 || result.overflow || typeof result.stdout !== 'string')
      throw new Error('Android startup command unconfirmed')
    return result.stdout
  }
  const check = () => {
    if (options.signal?.aborted) throw new Error('Android startup cancelled')
  }
  let local
  let device = 'not-attempted'
  let tokenReady = false
  let stage = 'machine-lock'
  let observed = false
  let failed = false
  let needsInspection = false
  fs.mkdirSync(options.directory, { mode: 0o700 })
  try {
    local = save(lock, { schema: 1, pid: process.pid, deviceToken, directory: options.directory })
    check()
    save(path.join(options.directory, 'manifest.json'), { schema: 1, scope: 'owned-startup-observation',
      packageName: options.packageName, component: options.component, apkSHA256: options.apkSHA256,
      sourceSHA256: options.sourceSHA256, deviceSHA256: hash(options.serial), deviceToken })
    stage = 'device-lock'
    if ((await read(['get-state'])).trim() !== 'device') throw new Error('Android device unavailable')
    check()
    // An uncertain mkdir reply retains the host lock; do not guess ownership.
    device = 'unknown'
    const claim = await read(shell('sh', '-c', `if mkdir -m 700 ${shellQuote(deviceLock)}; then printf 'XIM_LOCK:owned\\n'; else printf 'XIM_LOCK:busy\\n'; fi`))
    if (claim === 'XIM_LOCK:busy\n') device = 'busy'
    else if (claim === 'XIM_LOCK:owned\n') device = 'owned'
    else throw new Error('Device lock ownership unconfirmed')
    if (device !== 'owned') throw new Error('Device QA lock is occupied')
    await read(shell('mkdir', '-m', '700', deviceToken))
    tokenReady = true
    stage = 'apk-before'
    check()
    await installedAPK(read, options.packageName, options.apkSHA256)
    stage = 'launch'
    const launched = await app.launch()
    save(path.join(options.directory, 'launch.json'), { schema: 1, processID: launched.pid,
      startTicks: launched.startTicks, bootSHA256: hash(launched.boot), before: launched.before, observed: launched.observed })
    stage = 'interaction'
    await openFirstAndroidChat(options, { pause: dependencies.pause, run: async args => {
      check()
      await app.snapshot()
      check()
      return run(args)
    } })
    stage = 'capture'
    let complete = false
    for (let attempt = 0; attempt < 30; attempt++) {
      check()
      await app.snapshot()
      const directory = path.join(options.directory, `capture-${String(attempt + 1).padStart(2, '0')}`)
      await captureAndroidStartup({ ...options, directory }, { run })
      const after = await app.snapshot()
      if (correlate(readJSON(path.join(directory, 'trace.json')), launched, after)) {
        complete = true
        break
      }
      if (attempt < 29) await (dependencies.pause ?? waitForPoll)(options.signal)
    }
    if (!complete) throw new Error('Startup trace is missing an interaction milestone')
    stage = 'apk-after'
    await installedAPK(read, options.packageName, options.apkSHA256)
    check()
    observed = true
  } catch {
    failed = true
  } finally {
    // Cleanup ignores cancellation, waits for every command, and never retries
    // force-stop or lock removal after an ambiguous receipt.
    if (app.state().mayBeRunning) {
      try { await app.stop() } catch { needsInspection = true }
    }
    if (!app.state().mayBeRunning && device === 'owned' && tokenReady) {
      try {
        await read(shell('rmdir', deviceToken))
        await read(shell('rmdir', deviceLock))
        device = 'released'
      } catch { needsInspection = true }
    }
    if (device === 'unknown' || device === 'owned' || app.state().mayBeRunning)
      needsInspection = true
    if (local && !needsInspection) {
      try {
        const current = fs.lstatSync(lock)
        if (current.ino !== local.ino || current.dev !== local.dev)
          throw new Error('Machine QA lock changed')
        fs.unlinkSync(lock)
      } catch { needsInspection = true }
    }
  }
  const status = { schema: 1, scope: 'owned-startup-observation',
    state: needsInspection ? 'inspection-required' : failed || !observed ? 'incomplete' : 'observed',
    stage, process: app.state(), deviceLock: device, performanceSample: false }
  save(path.join(options.directory, 'status.json'), status)
  if (status.state !== 'observed')
    throw new Error('Android startup incomplete; retain evidence and inspect status before retrying')
  return status
}

module.exports = { correlate, installedAPK, runAndroidStartup }
