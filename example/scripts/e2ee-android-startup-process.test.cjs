const assert = require('node:assert/strict')
const { test } = require('node:test')
const { createAndroidStartupProcess, processReceipt, processStartTicks, uptime } = require('./e2ee-android-startup-process.cjs')

const packageName = 'com.fixture.xim'
const component = `${packageName}/.MainActivity`
const initialBoot = '00000000-0000-0000-0000-000000000001'
function stat (pid, ticks, name = packageName) {
  const fields = Array(40).fill('0')
  fields[0] = 'S'
  fields[19] = ticks
  return `${pid} (${name}) ${fields.join(' ')}\n`
}

function fixture (options = {}) {
  const commands = []
  const state = { pid: options.preexisting ? 42 : undefined, ticks: '1000', boot: initialBoot }
  const run = async args => {
    commands.push(args)
    if (args[1] === "'cat'") {
      if (args[2] === "'/proc/sys/kernel/random/boot_id'") return { code: 0, stdout: state.boot + '\n' }
      if (args[2] === "'/proc/uptime'") return { code: 0, stdout: '123.45 0.00\n' }
      return { code: 0, stdout: stat(state.pid, state.ticks) }
    }
    if (args[1] === "'sh'") return { code: 0, stdout: options.missingReceipt ? '' : state.pid
      ? `${state.pid}\n\nXIM_PID_STATUS:0\n` : '\nXIM_PID_STATUS:1\n' }
    assert.equal(args[1], "'am'")
    if (args[2] === "'start'") {
      state.pid = 42
      options.afterLaunch?.()
      return { code: options.lostLaunch ? null : 0, stdout: options.lostLaunch ? ''
        : `Status: ok\nLaunchState: ${options.warm ? 'WARM' : 'COLD'}\nActivity: ${options.wrongActivity ? 'com.other/.MainActivity' : component}\nComplete\n` }
    }
    assert.equal(args[2], "'force-stop'")
    if (!options.stillRunning) state.pid = undefined
    return { code: options.lostStop ? null : 0, stdout: '' }
  }
  const process = createAndroidStartupProcess({ packageName, component, run, signal: options.signal })
  return { process, commands, state, launches: () => commands.filter(args => args[2] === "'start'").length,
    stops: () => commands.filter(args => args[2] === "'force-stop'").length }
}

test('represents proc uptime as a ten-millisecond observation interval, not an exact timestamp', () => {
  assert.deepEqual(uptime('123.45 7.89\n'), { lowerMs: 123450, upperMs: 123460 })
  for (const value of ['123', '123.456 7.89', '-1.00 0.00', 'NaN 0.00', '001.00 0.00'])
    assert.throws(() => uptime(value))
})

test('requires an explicit remote process receipt for presence and absence', () => {
  assert.equal(processReceipt('42\n\nXIM_PID_STATUS:0\n'), 42)
  assert.equal(processReceipt('\nXIM_PID_STATUS:1\n'), undefined)
  for (const value of ['', '42\n', '\nXIM_PID_STATUS:0\n', '42\n\nXIM_PID_STATUS:1\n', '42 43\n\nXIM_PID_STATUS:0\n'])
    assert.throws(() => processReceipt(value))
})

test('identifies proc stat start ticks even when the process name contains parentheses', () => {
  assert.equal(processStartTicks(stat(42, '123456', 'name with ) brackets'), 42), '123456')
  assert.throws(() => processStartTicks(stat(43, '123456'), 42))
  assert.throws(() => processStartTicks('42 (short) S 1 2\n', 42))
})

test('starts only an absent app and confirms the owned process exit', async () => {
  const f = fixture()
  const started = await f.process.launch()
  assert.equal(started.pid, 42)
  assert.equal(started.startTicks, '1000')
  assert.deepEqual(f.process.state(), { phase: 'running', mayBeRunning: true, owned: true })
  assert.equal((await f.process.snapshot()).pid, 42)
  const stopped = await f.process.stop()
  assert.equal(stopped.processExited, true)
  assert.equal(f.process.state().mayBeRunning, false)
  assert.equal(f.launches(), 1)
  assert.equal(f.stops(), 1)
  assert.equal((await f.process.stop()).processExited, true)
  assert.equal(f.stops(), 1)
})

test('leaves a pre-existing app untouched and does not claim its exit', async () => {
  const f = fixture({ preexisting: true })
  await assert.rejects(f.process.launch(), /already running/)
  assert.deepEqual(await f.process.stop(), { owned: false, processExited: false })
  assert.equal(f.launches(), 0)
  assert.equal(f.stops(), 0)
  assert.equal(f.state.pid, 42)
})

test('a lost launch reply does not grant ownership of a newly discovered PID', async () => {
  const f = fixture({ lostLaunch: true })
  await assert.rejects(f.process.launch(), /unconfirmed/)
  await assert.rejects(f.process.stop(), /ownership/)
  assert.equal(f.process.state().mayBeRunning, true)
  assert.equal(f.process.state().owned, false)
  assert.equal(f.stops(), 0)
})

for (const variant of ['warm', 'wrongActivity']) {
  test(`rejects ${variant} launch evidence without assuming process ownership`, async () => {
    const f = fixture({ [variant]: true })
    await assert.rejects(f.process.launch(), /unconfirmed/)
    await assert.rejects(f.process.stop(), /ownership/)
    assert.equal(f.stops(), 0)
  })
}

test('a missing remote lookup receipt cannot be mistaken for a cold app', async () => {
  const f = fixture({ missingReceipt: true })
  await assert.rejects(f.process.launch(), /lookup unconfirmed/)
  assert.equal(f.launches(), 0)
})

test('a reused PID is not stopped as the original app lifetime', async () => {
  const f = fixture()
  await f.process.launch()
  f.state.ticks = '1001'
  await assert.rejects(f.process.snapshot(), /changed/)
  await assert.rejects(f.process.stop(), /inspection/)
  assert.equal(f.stops(), 0)
  assert.equal(f.process.state().mayBeRunning, true)
})

test('a device reboot prevents stopping the replacement process', async () => {
  const f = fixture()
  await f.process.launch()
  f.state.boot = '00000000-0000-0000-0000-000000000002'
  await assert.rejects(f.process.stop(), /boot changed/)
  assert.equal(f.stops(), 0)
})

test('cancellation before launch performs no device commands', async () => {
  const signal = AbortSignal.abort()
  const f = fixture({ signal })
  await assert.rejects(f.process.launch(), /cancelled/)
  assert.equal(f.commands.length, 0)
  assert.equal(f.process.state().mayBeRunning, false)
})

test('cancellation after confirmed launch still permits owned cleanup', async () => {
  const controller = new AbortController()
  const f = fixture({ signal: controller.signal, afterLaunch: () => controller.abort() })
  await assert.rejects(f.process.launch(), /cancelled/)
  assert.equal(f.process.state().owned, true)
  assert.equal((await f.process.stop()).processExited, true)
  assert.equal(f.stops(), 1)
})

test('a lost stop receipt can be resolved by reads without repeating the stop command', async () => {
  const f = fixture({ lostStop: true })
  await f.process.launch()
  await assert.rejects(f.process.stop(), /unconfirmed/)
  assert.equal(f.process.state().mayBeRunning, true)
  assert.equal((await f.process.stop()).processExited, true)
  assert.equal(f.stops(), 1)
})

test('a process remaining after stop is not automatically stopped a second time', async () => {
  const f = fixture({ stillRunning: true })
  await f.process.launch()
  await assert.rejects(f.process.stop(), /exit unconfirmed/)
  await assert.rejects(f.process.stop(), /inspection/)
  assert.equal(f.stops(), 1)
  assert.equal(f.process.state().mayBeRunning, true)
})

test('an already exited owned process requires no stop mutation', async () => {
  const f = fixture()
  await f.process.launch()
  f.state.pid = undefined
  assert.equal((await f.process.stop()).processExited, true)
  assert.equal(f.stops(), 0)
})

test('cannot launch a second sample through the same process controller', async () => {
  const f = fixture()
  await f.process.launch()
  await f.process.stop()
  await assert.rejects(f.process.launch(), /already attempted/)
  assert.equal(f.launches(), 1)
})

test('rejects a component outside the named QA package', () => {
  assert.throws(() => createAndroidStartupProcess({ packageName, component: 'com.other/.Main', run: async () => assert.fail('device') }))
})
