const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { test } = require('node:test')
const { parse } = require('./capture-e2ee-android-startup.cjs')
const { captureAndroidStartup } = require('./e2ee-android-startup-capture.cjs')
const { parseStartupTrace } = require('./e2ee-android-startup-trace.cjs')

function pair (phase = 'home-data-layout', atMs = 2, overrides = {}) {
  const milestone = { schema: 1, clock: 'js-monotonic', phase, atMs }
  const native = { schema: 1, phase, jsAtMs: atMs, status: 'observed', clock: 'android-elapsed-realtime',
    processID: 42, processStartedAtMs: 100, sampledAtMs: 500 + atMs, debuggable: false, ...overrides }
  return `[IMStartup] ${JSON.stringify(milestone)}\n[IMStartupClock] ${JSON.stringify(native)}\n`
}

test('reads only fixed application records and never emits a cold-start performance sample', () => {
  const result = parseStartupTrace('unrelated private account message\n' + pair() + pair('chat-press', 3), 42)
  assert.equal(result.records.length, 2)
  assert.equal(result.nativeClockAvailable, true)
  assert.equal(result.invalidated, false)
  assert.equal('elapsedMs' in result, false)
  assert.equal('timingPassed' in result, false)
  assert.equal(JSON.stringify(result).includes('private'), false)
})

test('retains unavailable native clocks without inventing device timestamps', () => {
  const raw = '[IMStartup] {"schema":1,"clock":"js-monotonic","phase":"chat-press","atMs":2}\n'
    + '[IMStartupClock] {"schema":1,"phase":"chat-press","jsAtMs":2,"status":"unavailable"}\n'
  const result = parseStartupTrace(raw, 42)
  assert.equal(result.nativeClockAvailable, false)
  assert.equal('sampledAtMs' in result.records[0].native, false)
})

test('retains invalidating user actions as failed attempt evidence', () => {
  const result = parseStartupTrace(pair() + pair('press-before-ready', 3), 42)
  assert.equal(result.invalidated, true)
  assert.equal(result.records.length, 2)
})

for (const [name, raw] of [
  ['empty logs', ''],
  ['malformed JSON', '[IMStartup] broken'],
  ['duplicate phases', pair() + pair()],
  ['missing companion', pair().split('\n')[0]],
  ['wrong process', pair('chat-press', 2, { processID: 43 })],
  ['wrong JS association', pair('chat-press', 2, { jsAtMs: 3 })],
  ['unexpected private field', pair('chat-press', 2, { token: 'secret' })],
  ['backward sample', pair() + pair('chat-press', 3, { sampledAtMs: 501 })],
  ['restarted process', pair() + pair('chat-press', 3, { processStartedAtMs: 101 })],
  ['changed build marker', pair() + pair('chat-press', 3, { debuggable: true })],
]) {
  test(`rejects ${name} without returning partial success`, () => {
    assert.throws(() => parseStartupTrace(raw, 42), /Invalid Android startup trace/)
  })
}

function fixture (t, options = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'xim-startup-capture-test-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const input = { adb: '/fixture/adb', serial: 'private-device', packageName: 'com.fixture.xim', directory: path.join(root, 'output') }
  const commands = []
  let pids = 0
  let boots = 0
  const run = async args => {
    commands.push(args)
    if (args[0] === 'get-state') return { code: 0, stdout: 'device\n' }
    if (args[0] === 'logcat') return { code: 0, stdout: options.raw ?? 'unrelated private message\n' + pair(), overflow: options.overflow }
    if (args[1] === "'pidof'") return { code: 0, stdout: String(++pids === 2 && options.restart ? 43 : 42) }
    if (args[1] === "'cat'") return { code: 0, stdout: ++boots === 2 && options.reboot
      ? '00000000-0000-0000-0000-000000000002' : '00000000-0000-0000-0000-000000000001' }
    assert.fail('Unexpected device command')
  }
  const read = file => JSON.parse(fs.readFileSync(path.join(input.directory, file), 'utf8'))
  return { input, run, commands, read }
}

test('capture uses read-only ADB commands, stores no unrelated logs, and refuses output reuse', async t => {
  const f = fixture(t)
  const status = await captureAndroidStartup(f.input, { run: f.run })
  assert.equal(status.state, 'captured')
  assert.equal(status.performanceSample, false)
  assert.equal(f.commands.length, 6)
  const log = f.commands.find(args => args[0] === 'logcat')
  assert.ok(log.includes('-d'))
  assert.ok(!log.includes('-c'))
  assert.equal(JSON.stringify([f.read('manifest.json'), f.read('trace.json'), f.read('status.json')]).includes('private'), false)
  await assert.rejects(captureAndroidStartup(f.input, { run: f.run }))
  assert.equal(f.commands.length, 6)
})

for (const changes of [{ restart: true }, { reboot: true }, { overflow: true }, { raw: '' }]) {
  test(`capture preserves incomplete status for ${Object.keys(changes)[0]}`, async t => {
    const f = fixture(t, changes)
    await assert.rejects(captureAndroidStartup(f.input, { run: f.run }))
    assert.equal(f.read('status.json').state, 'incomplete')
    assert.equal(f.read('status.json').performanceSample, false)
    assert.equal(fs.existsSync(path.join(f.input.directory, 'trace.json')), false)
  })
}

test('CLI rejects missing, duplicate and unknown arguments', () => {
  assert.throws(() => parse([]))
  assert.throws(() => parse(['--adb', '/adb', '--adb', '/other']))
  assert.throws(() => parse(['--prototype', 'x']))
  assert.deepEqual(parse(['--adb', '/adb', '--serial', 'phone', '--package', 'com.fixture.app', '--output', '/output']),
    { adb: '/adb', serial: 'phone', packageName: 'com.fixture.app', directory: '/output' })
})
