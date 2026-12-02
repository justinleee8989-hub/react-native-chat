const { shell, shellQuote } = require('./e2ee-android-transport.cjs')

function uptime (text) {
  const match = /^(0|[1-9][0-9]{0,11})\.([0-9]{2}) [0-9]+\.[0-9]{2}\n?$/.exec(text)
  if (!match) throw new Error('Android uptime unavailable')
  const lowerMs = Number(match[1]) * 1000 + Number(match[2]) * 10
  if (!Number.isSafeInteger(lowerMs + 10)) throw new Error('Android uptime unavailable')
  return { lowerMs, upperMs: lowerMs + 10 }
}

function processReceipt (text) {
  const match = /^(?:([1-9][0-9]{0,9})\n)?\nXIM_PID_STATUS:([01])\n$/.exec(text)
  if (!match || (match[2] === '0') !== !!match[1]) throw new Error('Android process lookup unconfirmed')
  return match[1] ? Number(match[1]) : undefined
}

function processStartTicks (text, pid) {
  const end = text.lastIndexOf(') ')
  if (!text.startsWith(`${pid} (`) || end < 0) throw new Error('Android process identity unavailable')
  const fields = text.slice(end + 2).trim().split(/\s+/)
  if (fields.length < 20 || !/^[A-Za-z]$/.test(fields[0]) || !/^[1-9][0-9]{0,19}$/.test(fields[19]))
    throw new Error('Android process identity unavailable')
  return fields[19]
}

function canonicalComponent (value) {
  const parts = value.split('/')
  if (parts.length !== 2) throw new Error('Invalid Android QA component')
  return `${parts[0]}/${parts[1].startsWith('.') ? parts[0] + parts[1] : parts[1]}`
}

// The caller must hold the machine/device QA lease and use an isolated app.
// This controller never clears data, installs packages or stops a pre-existing app.
function createAndroidStartupProcess ({ packageName, component, run, signal }) {
  if (typeof packageName !== 'string' || !/^[a-zA-Z][a-zA-Z0-9_]*(?:\.[a-zA-Z][a-zA-Z0-9_]*)+$/.test(packageName)
    || typeof component !== 'string' || !/^[a-zA-Z0-9_.]+\/[a-zA-Z0-9_.$]+$/.test(component)
    || component.split('/')[0] !== packageName || typeof run !== 'function')
    throw new Error('Invalid Android QA process options')
  const target = canonicalComponent(component)
  let phase = 'new'
  let attempted = false
  let startConfirmed = false
  let exited = false
  let stopSent = false
  let owned
  let before
  const check = () => {
    if (signal?.aborted) throw new Error('Android startup cancelled')
  }
  const read = async args => {
    const result = await run(args)
    if (result.code !== 0 || result.overflow || typeof result.stdout !== 'string')
      throw new Error('Android QA process command unconfirmed')
    return result.stdout
  }
  const boot = async () => {
    const value = (await read(shell('cat', '/proc/sys/kernel/random/boot_id'))).trim()
    if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value))
      throw new Error('Android boot identity unavailable')
    return value
  }
  const inspect = async () => {
    const epoch = await boot()
    // A bare pidof exit=1 also occurs on ADB errors. An explicit remote receipt
    // distinguishes confirmed absence from a lost/failed transport.
    const script = `pidof ${shellQuote(packageName)}\nresult=$?\nprintf '\\nXIM_PID_STATUS:%s\\n' "$result"`
    const pid = processReceipt(await read(shell('sh', '-c', script)))
    const startTicks = pid === undefined ? undefined : processStartTicks(await read(shell('cat', `/proc/${pid}/stat`)), pid)
    const observed = uptime(await read(shell('cat', '/proc/uptime')))
    if (await boot() !== epoch) throw new Error('Android rebooted during process observation')
    return { boot: epoch, pid, startTicks, observed }
  }
  const same = value => owned && value.boot === owned.boot && value.pid === owned.pid && value.startTicks === owned.startTicks
  return {
    state: () => ({ phase, mayBeRunning: attempted && !exited, owned: !!owned }),
    async launch () {
      if (phase !== 'new') throw new Error('Android startup was already attempted')
      phase = 'checking'
      try {
        check()
        before = await inspect()
        check()
        if (before.pid !== undefined) throw new Error('QA app is already running')
        phase = 'starting'
        attempted = true
        const response = await read(shell('am', 'start', '-W', '-n', component, '-a', 'android.intent.action.MAIN', '-c', 'android.intent.category.LAUNCHER'))
        const activities = [...response.matchAll(/^Activity: (\S+)\s*$/gm)]
        if (!/^Status: ok\s*$/m.test(response) || /Warning:|Error:|Status: timeout/.test(response)
          || activities.length !== 1 || canonicalComponent(activities[0][1]) !== target
          || (/^LaunchState:/m.test(response) && !/^LaunchState: COLD\s*$/m.test(response)))
          throw new Error('Android cold launch unconfirmed')
        startConfirmed = true
        const after = await inspect()
        if (after.boot !== before.boot) throw new Error('Android boot changed during launch')
        if (after.pid === undefined) {
          exited = true
          throw new Error('Android app exited during launch')
        }
        owned = after
        phase = 'running'
        check()
        return { ...after, observed: { ...after.observed }, before: { ...before.observed } }
      } catch (error) {
        phase = exited ? 'stopped' : attempted ? 'unconfirmed' : 'not-started'
        throw error
      }
    },
    async snapshot () {
      if (!owned || exited) throw new Error('No owned Android startup process')
      try {
        const value = await inspect()
        if (!same(value)) throw new Error('Android startup process changed')
        return value
      } catch (error) {
        phase = 'unconfirmed'
        throw error
      }
    },
    async stop () {
      // Abort requests must not bypass cleanup of an owned process. A lost
      // launch reply, however, grants no authority to kill a newly found PID.
      if (!attempted) return { owned: false, processExited: false }
      if (exited) return { owned: !!owned, processExited: true }
      if (!startConfirmed || !owned) throw new Error('Android launch ownership requires inspection')
      try {
        const current = await inspect()
        if (current.boot !== owned.boot) throw new Error('Android boot changed before stop')
        if (current.pid !== undefined) {
          if (!same(current) || stopSent) throw new Error('Android process stop requires inspection')
          phase = 'stopping'
          stopSent = true
          await read(shell('am', 'force-stop', packageName))
        }
        const after = await inspect()
        if (after.boot !== owned.boot || after.pid !== undefined) throw new Error('Android process exit unconfirmed')
        exited = true
        phase = 'stopped'
        return { owned: true, processExited: true, observed: after.observed, boot: after.boot }
      } catch (error) {
        phase = 'unconfirmed'
        throw error
      }
    },
  }
}

module.exports = { createAndroidStartupProcess, processReceipt, processStartTicks, uptime }
