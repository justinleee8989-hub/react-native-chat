const path = require('node:path')
const { adbTransport, shell } = require('./e2ee-android-transport.cjs')
const { parseStartupHierarchy, startupTapPoint } = require('./e2ee-android-startup-hierarchy.cjs')

function waitForPoll (signal) {
  return new Promise(resolve => {
    const finish = () => { clearTimeout(timer); signal?.removeEventListener('abort', finish); resolve() }
    const timer = setTimeout(finish, 200)
    signal?.addEventListener('abort', finish, { once: true })
    if (signal?.aborted) finish()
  })
}

// Called by the serial QA driver only after its owned app has been launched.
// One real tap is attempted. A lost tap receipt is not retried and no hierarchy
// text or coordinates are returned as a performance measurement.
async function openFirstAndroidChat (options, dependencies = {}) {
  const { adb, serial, packageName, signal, attempts = 30 } = options
  if (typeof adb !== 'string' || !path.isAbsolute(adb) || typeof serial !== 'string'
    || !/^[a-zA-Z0-9_.:-]{1,200}$/.test(serial) || typeof packageName !== 'string'
    || !/^[a-zA-Z][a-zA-Z0-9_]*(?:\.[a-zA-Z][a-zA-Z0-9_]*)+$/.test(packageName)
    || !Number.isSafeInteger(attempts) || attempts < 1 || attempts > 30)
    throw new Error('Invalid Android startup interaction options')
  const run = dependencies.run ?? adbTransport(adb, serial)
  const pause = dependencies.pause ?? waitForPoll
  const check = () => {
    if (signal?.aborted) throw new Error('Android startup interaction cancelled')
  }
  const command = async args => {
    check()
    const result = await run(args)
    check()
    if (result.code !== 0 || result.overflow || typeof result.stdout !== 'string')
      throw new Error('Android startup interaction command failed')
    return result.stdout
  }
  const inspect = async () => parseStartupHierarchy(await command(shell('uiautomator', 'dump', '/dev/tty')), packageName)
  let tapped = false
  for (let attempt = 0; attempt < attempts; attempt++) {
    const hierarchy = await inspect()
    if (hierarchy.chat) throw new Error('Startup interaction began on a chat page')
    const point = startupTapPoint(hierarchy)
    if (point) {
      await command(shell('input', 'tap', String(point.x), String(point.y)))
      tapped = true
      break
    }
    await pause(signal)
    check()
  }
  if (!tapped) throw new Error('Startup list did not become actionable')
  for (let attempt = 0; attempt < attempts; attempt++) {
    const hierarchy = await inspect()
    if (hierarchy.chat)
      return { state: 'chat-opened', source: 'android-accessibility-interaction', taps: 1, performanceSample: false }
    await pause(signal)
    check()
  }
  throw new Error('Startup tap did not open a chat page')
}

module.exports = { openFirstAndroidChat, waitForPoll }
