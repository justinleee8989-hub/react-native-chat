const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { adbTransport, save, shell } = require('./e2ee-android-transport.cjs')
const { parseStartupTrace } = require('./e2ee-android-startup-trace.cjs')

const hash = value => crypto.createHash('sha256').update(value).digest('hex')

// A finite, read-only log snapshot. This deliberately does not launch, stop,
// install, clear logs, tap a device, or turn application callbacks into a pass.
async function captureAndroidStartup (options, dependencies = {}) {
  const { adb, serial, packageName, directory } = options
  if (typeof adb !== 'string' || !path.isAbsolute(adb) || typeof serial !== 'string'
    || !/^[a-zA-Z0-9_.:-]{1,200}$/.test(serial) || typeof packageName !== 'string'
    || !/^[a-zA-Z][a-zA-Z0-9_]*(?:\.[a-zA-Z][a-zA-Z0-9_]*)+$/.test(packageName)
    || typeof directory !== 'string' || !path.isAbsolute(directory))
    throw new Error('Invalid Android startup capture options')
  const run = dependencies.run ?? adbTransport(adb, serial)
  fs.mkdirSync(directory, { mode: 0o700 })
  let stage = 'device'
  const read = async args => {
    const result = await run(args)
    if (result.code !== 0 || result.overflow || typeof result.stdout !== 'string')
      throw new Error('Android startup capture unavailable')
    return result.stdout.trim()
  }
  const identity = async () => {
    const boot = await read(shell('cat', '/proc/sys/kernel/random/boot_id'))
    const pid = await read(shell('pidof', packageName))
    if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(boot)
      || !/^[1-9][0-9]{0,9}$/.test(pid) || !Number.isSafeInteger(Number(pid)))
      throw new Error('Android startup identity unavailable')
    return { boot, processID: Number(pid) }
  }
  try {
    save(path.join(directory, 'manifest.json'), { schema: 1, scope: 'startup-diagnostic-snapshot', deviceSHA256: hash(serial), packageName })
    if (await read(['get-state']) !== 'device')
      throw new Error('Android device unavailable')
    stage = 'identity-before'
    const before = await identity()
    stage = 'diagnostics'
    const raw = await read(['logcat', '-b', 'main', '-d', '--pid', String(before.processID), '-v', 'raw', 'ReactNativeJS:I', '*:S'])
    const trace = parseStartupTrace(raw, before.processID)
    stage = 'identity-after'
    const after = await identity()
    if (before.boot !== after.boot || before.processID !== after.processID)
      throw new Error('Android process changed during capture')
    stage = 'save'
    save(path.join(directory, 'trace.json'), { schema: 1, scope: 'startup-diagnostic-snapshot',
      bootSHA256: hash(before.boot), processID: before.processID, ...trace })
    const status = { schema: 1, state: 'captured', scope: 'startup-diagnostic-snapshot',
      nativeClockAvailable: trace.nativeClockAvailable, invalidated: trace.invalidated, performanceSample: false }
    save(path.join(directory, 'status.json'), status)
    return status
  } catch {
    save(path.join(directory, 'status.json'), { schema: 1, state: 'incomplete', stage, performanceSample: false })
    throw new Error('Android startup capture incomplete; retain the output directory')
  }
}

module.exports = { captureAndroidStartup }
