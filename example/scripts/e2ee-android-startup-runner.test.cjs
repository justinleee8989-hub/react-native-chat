const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { test } = require('node:test')
const { runAndroidStartup } = require('./e2ee-android-startup-runner.cjs')
const { parse } = require('./run-e2ee-android-startup.cjs')

const packageName = 'com.fixture.xim'
const component = `${packageName}/.MainActivity`
const boot = '00000000-0000-0000-0000-000000000001'
const apk = '/data/app/~~fixture==/com.fixture.xim-abc_123==/base.apk'
const apkSHA256 = 'a'.repeat(64)
const phases = ['home-data-layout', 'startup-cover-hidden-commit', 'native-splash-hide-requested',
  'chat-press', 'chat-route-commit', 'chat-layout', 'chat-transition-end']
function logs (changes, count) {
  const selected = changes.missingMilestone || (changes.lateMilestone && count === 1) ? phases.slice(0, -1) : phases
  return selected.map((phase, index) => '[IMStartup] ' + JSON.stringify({ schema: 1, clock: 'js-monotonic', phase, atMs: index })
    + '\n[IMStartupClock] ' + JSON.stringify({ schema: 1, phase, jsAtMs: index, status: 'observed',
      clock: 'android-elapsed-realtime', processID: 42, processStartedAtMs: changes.staleClock ? 50000 : 150000,
      sampledAtMs: 160000 + index, debuggable: !!changes.debuggable })).join('\n') + '\n'
}

function fixture (t, changes = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'xim-startup-runner-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const options = { adb: '/fixture/adb', serial: 'fixture-device', packageName, component, isolatedQA: true,
    apkSHA256, sourceSHA256: 'b'.repeat(64), directory: path.join(root, 'output'), signal: changes.signal }
  const lock = path.join(root, 'machine.lock')
  const commands = []
  let pid = changes.preexisting ? 42 : undefined
  let launched = false
  let tapped = false
  let logReads = 0
  let hashes = 0
  const run = async args => {
    commands.push(args)
    const ok = stdout => ({ code: 0, stdout })
    if (args[0] === 'get-state') return ok('device\n')
    if (args[0] === 'logcat') return ok(logs(changes, ++logReads))
    assert.equal(args[0], 'shell')
    if (args[1] === "'sh'") {
      if (args[3].includes('XIM_LOCK:')) {
        if (changes.lostClaim) return { code: null, stdout: '' }
        return ok(changes.busy ? 'XIM_LOCK:busy\n' : 'XIM_LOCK:owned\n')
      }
      return ok(pid ? `${pid}\n\nXIM_PID_STATUS:0\n` : '\nXIM_PID_STATUS:1\n')
    }
    if (args[1] === "'mkdir'") return ok('')
    if (args[1] === "'rmdir'") return changes.lostRelease ? { code: null, stdout: '' } : ok('')
    if (args[1] === "'pm'") return ok(`package:${apk}\n` + (changes.splitAPK ? 'package:/data/app/fixture/split.apk\n' : ''))
    if (args[1] === "'sha256sum'") {
      hashes++
      return ok(`${changes.wrongAPK || (changes.replacedAPK && hashes > 1) ? 'c'.repeat(64) : apkSHA256}  ${apk}\n`)
    }
    if (args[1] === "'pidof'") return ok(`${pid}\n`)
    if (args[1] === "'cat'") {
      if (args[2] === "'/proc/sys/kernel/random/boot_id'") return ok(boot + '\n')
      if (args[2] === "'/proc/uptime'") return ok(`${launched ? '200.00' : '100.00'} 0.00\n`)
      const fields = Array(40).fill('0')
      fields[0] = 'S'
      fields[19] = '1000'
      return ok(`${pid} (${packageName}) ${fields.join(' ')}\n`)
    }
    if (args[1] === "'am'") {
      if (args[2] === "'start'") {
        launched = true
        pid = 42
        changes.afterLaunch?.()
        return changes.lostLaunch ? { code: null, stdout: '' }
          : ok(`Status: ok\nLaunchState: COLD\nActivity: ${component}\nComplete\n`)
      }
      assert.equal(args[2], "'force-stop'")
      if (!changes.stillRunning) pid = undefined
      return ok('')
    }
    if (args[1] === "'input'") {
      tapped = true
      return changes.lostTap ? { code: null, stdout: '' } : ok('')
    }
    assert.equal(args[1], "'uiautomator'")
    const node = (id, children = '') => `<node resource-id="${id}" package="${packageName}" enabled="true" clickable="true" bounds="[0,0][100,200]">${children}</node>`
    return ok('<hierarchy>' + (tapped ? node('xim-startup-chat') : node('xim-startup-list', node('xim-startup-first-chat'))) + '</hierarchy>')
  }
  return { options, lock, commands, dependencies: { run, lock, pause: async () => {} },
    status: () => JSON.parse(fs.readFileSync(path.join(options.directory, 'status.json'), 'utf8')),
    count: name => commands.filter(args => args[1] === `'${name}'`).length }
}

test('serially observes one installed release process and releases locks only after its exit', async t => {
  const f = fixture(t)
  const result = await runAndroidStartup(f.options, f.dependencies)
  assert.equal(result.state, 'observed')
  assert.equal(result.performanceSample, false)
  assert.equal(result.process.mayBeRunning, false)
  assert.equal(f.count('input'), 1)
  assert.equal(f.count('rmdir'), 2)
  assert.equal(fs.existsSync(f.lock), false)
  const stop = f.commands.findIndex(args => args[2] === "'force-stop'")
  assert.ok(stop >= 0 && stop < f.commands.findIndex(args => args[1] === "'rmdir'"))
  assert.equal(fs.existsSync(path.join(f.options.directory, 'capture-01', 'trace.json')), true)
})

test('waits for a late transition record without a second tap or process launch', async t => {
  const f = fixture(t, { lateMilestone: true })
  await runAndroidStartup(f.options, f.dependencies)
  assert.equal(f.commands.filter(args => args[0] === 'logcat').length, 2)
  assert.equal(f.count('input'), 1)
  assert.equal(f.commands.filter(args => args[2] === "'start'").length, 1)
})

for (const variant of ['wrongAPK', 'splitAPK', 'preexisting', 'busy']) {
  test(`rejects ${variant} before any application launch or stop`, async t => {
    const f = fixture(t, { [variant]: true })
    await assert.rejects(runAndroidStartup(f.options, f.dependencies))
    assert.equal(f.count('am'), 0)
    assert.equal(f.status().state, 'incomplete')
    assert.equal(fs.existsSync(f.lock), false)
    if (variant === 'busy') assert.equal(f.count('rmdir'), 0)
  })
}

for (const variant of ['lostClaim', 'lostLaunch', 'stillRunning', 'lostRelease']) {
  test(`retains the machine lock after ${variant} instead of starting a replacement run`, async t => {
    const f = fixture(t, { [variant]: true })
    await assert.rejects(runAndroidStartup(f.options, f.dependencies))
    assert.equal(fs.existsSync(f.lock), true)
    assert.equal(f.status().state, 'inspection-required')
    const count = f.commands.length
    await assert.rejects(runAndroidStartup({ ...f.options, directory: f.options.directory + '-retry' }, f.dependencies))
    assert.equal(f.commands.length, count)
    if (variant === 'lostClaim' || variant === 'lostLaunch') assert.equal(f.count('rmdir'), 0)
    if (variant === 'lostLaunch') assert.equal(f.commands.some(args => args[2] === "'force-stop'"), false)
    if (variant === 'lostRelease') assert.equal(f.count('rmdir'), 1)
  })
}

for (const variant of ['lostTap', 'debuggable', 'staleClock', 'replacedAPK', 'missingMilestone']) {
  test(`keeps ${variant} evidence incomplete while cleaning up the owned app`, async t => {
    const f = fixture(t, { [variant]: true })
    await assert.rejects(runAndroidStartup(f.options, f.dependencies))
    assert.equal(f.status().state, 'incomplete')
    assert.equal(f.status().process.mayBeRunning, false)
    assert.equal(f.count('input'), 1)
    assert.equal(fs.existsSync(f.lock), false)
    if (variant === 'missingMilestone') assert.equal(f.commands.filter(args => args[0] === 'logcat').length, 30)
  })
}

test('cancellation after launch still cleans up the owned app before releasing locks', async t => {
  const controller = new AbortController()
  const f = fixture(t, { signal: controller.signal, afterLaunch: () => controller.abort() })
  await assert.rejects(runAndroidStartup(f.options, f.dependencies))
  assert.equal(f.status().state, 'incomplete')
  assert.equal(f.count('input'), 0)
  assert.equal(f.commands.filter(args => args[2] === "'force-stop'").length, 1)
  assert.equal(fs.existsSync(f.lock), false)
})

test('requires isolated QA acknowledgement before creating output or accessing a device', async t => {
  const f = fixture(t)
  await assert.rejects(runAndroidStartup({ ...f.options, isolatedQA: false }, f.dependencies))
  assert.equal(f.commands.length, 0)
  assert.equal(fs.existsSync(f.options.directory), false)
})

test('an existing machine lock is not removed or bypassed', async t => {
  const f = fixture(t)
  fs.writeFileSync(f.lock, 'other run')
  await assert.rejects(runAndroidStartup(f.options, f.dependencies))
  assert.equal(f.commands.length, 0)
  assert.equal(fs.readFileSync(f.lock, 'utf8'), 'other run')
})

test('CLI requires every artifact identity and the isolated QA flag without duplicate options', () => {
  const args = ['--adb', '/fixture/adb', '--serial', 'fixture', '--package', packageName, '--component', component,
    '--output', '/fixture/output', '--apk-sha256', apkSHA256, '--source-sha256', 'b'.repeat(64), '--isolated-qa']
  assert.equal(parse(args).isolatedQA, true)
  assert.throws(() => parse(args.slice(0, -1)))
  assert.throws(() => parse([...args, '--isolated-qa']))
  assert.throws(() => parse([...args, '--package', packageName]))
})
