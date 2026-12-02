const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { test } = require('node:test')
const { runAndroidBenchmark } = require('./e2ee-android-runner.cjs')
const { exitCode, launchScript, shellQuote } = require('./e2ee-android-transport.cjs')
const { parse } = require('./run-e2ee-android.cjs')

function fixture (t, changes = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'xim-qa-driver-test-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const binary = Buffer.alloc(64)
  Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1]).copy(binary)
  binary.writeUInt16LE(183, 18)
  fs.writeFileSync(path.join(root, 'binary'), binary)
  const options = { adb: '/fixture/adb', binary: path.join(root, 'binary'), serial: 'fixture-device', directory: path.join(root, 'output'),
    sourceSHA256: 'a'.repeat(64), binarySHA256: crypto.createHash('sha256').update(binary).digest('hex'), benchmark: 'text' }
  const lock = path.join(root, 'lock')
  const commands = []
  const description = 'Fixture / Android 14'
  const series = ['text-encrypt', 'text-decrypt'].map(scenario => ({ scenario, context: { platform: 'android', messages: 1 },
    samples: Array.from({ length: 100 }, (_, index) => ({ run: index + 1, elapsedMs: 1, ok: true })) }))
  const files = { 'provenance.json': { schema: 1, platform: 'android', architecture: 'aarch64', profile: 'release', sourceManifestSha256: options.sourceSHA256, deviceAndOS: description },
    'status.json': { schema: 1, completed: true, samples: [100, 100] },
    'measurement.json': { schema: 1, series },
    'samples.jsonl': series.flatMap(item => item.samples.map(sample => JSON.stringify({ scenario: item.scenario, sample }))).join('\n') + '\n' }
  const run = async args => {
    commands.push(args)
    if (args[0] === 'get-state')
      return { code: 0, stdout: 'device\n' }
    if (args[0] === 'pull') {
      const name = path.posix.basename(args[1])
      const value = changes.files?.[name] ?? files[name]
      if (value === false)
        return { code: 1, stdout: '' }
      fs.writeFileSync(args[2], typeof value === 'string' ? value : JSON.stringify(value))
      return { code: 0, stdout: '' }
    }
    if (args[1] === "'getprop'") {
      const props = { "'ro.product.cpu.abi'": 'arm64-v8a', "'ro.product.model'": 'Fixture', "'ro.build.version.release'": '14' }
      return { code: 0, stdout: props[args[2]] }
    }
    if (args[1] === "'sha256sum'")
      return { code: 0, stdout: changes.remoteHash ?? `${options.binarySHA256}  sampler\n` }
    if (args[1] === "'cat'")
      return { code: changes.receiptMissing ? 1 : 0, stdout: changes.receipt ?? '0\n' }
    if (args[1] === "'sh'")
      return { code: changes.launchCode ?? 0, stdout: '' }
    return { code: 0, stdout: '' }
  }
  return { options, lock, commands, files, run, status: () => JSON.parse(fs.readFileSync(path.join(options.directory, 'host-status.json'))) }
}

test('quotes device shell arguments and accepts only exact bounded exit receipts', () => {
  assert.equal(shellQuote("a'b$(id)"), "'a'\\''b$(id)'")
  assert.ok(launchScript('/data/local/tmp/qa', 'a'.repeat(64), "phone's $(id)").includes("'phone'\\''s $(id)'"))
  for (const invalid of ['', '0\nextra', ' 0', '-1', '256', '00', '1.0'])
    assert.equal(exitCode(invalid), undefined)
  assert.equal(exitCode('0\n'), 0)
  assert.equal(exitCode('137'), 137)
  assert.throws(() => parse(['--adb', '/adb', '--adb', '/other']))
  assert.throws(() => parse(['--prototype', 'x']))
})

test('collects only core evidence after remote exit and records a partial-scope result', async t => {
  const f = fixture(t)
  const result = await runAndroidBenchmark(f.options, { run: f.run, lock: f.lock })
  assert.equal(result.timingPassed, true)
  assert.equal(result.results.length, 2)
  assert.equal(f.status().state, 'complete')
  assert.equal(fs.existsSync(f.lock), false)
  const pulls = f.commands.filter(args => args[0] === 'pull')
  assert.deepEqual(pulls.map(args => path.posix.basename(args[1])), ['provenance.json', 'samples.jsonl', 'status.json', 'measurement.json'])
  const receipt = f.commands.findIndex(args => args[1] === "'cat'")
  assert.ok(f.commands.indexOf(pulls[0]) > receipt)
  assert.ok(!JSON.stringify(f.status()).includes('fixture-device'))
  const before = f.commands.length
  await assert.rejects(runAndroidBenchmark(f.options, { run: f.run, lock: f.lock }))
  assert.equal(f.commands.length, before)
})

test('retains the machine lock when adb ends without proof that its remote sampler exited', async t => {
  const f = fixture(t, { receiptMissing: true, launchCode: 1 })
  await assert.rejects(runAndroidBenchmark(f.options, { run: f.run, lock: f.lock }))
  assert.equal(f.status().state, 'remote-exit-unconfirmed')
  assert.equal(fs.existsSync(f.lock), true)
  assert.equal(f.commands.some(args => args[0] === 'pull'), false)
  const before = f.commands.length
  await assert.rejects(runAndroidBenchmark({ ...f.options, directory: f.options.directory + '-next' }, { run: f.run, lock: f.lock }))
  assert.equal(f.commands.length, before)
})

test('a confirmed nonzero remote exit preserves partial files and releases the lock', async t => {
  const f = fixture(t, { receipt: '1\n', launchCode: 1, files: { 'measurement.json': false } })
  await assert.rejects(runAndroidBenchmark(f.options, { run: f.run, lock: f.lock }))
  assert.equal(f.status().exitCode, 1)
  assert.equal(f.status().state, 'incomplete')
  assert.ok(f.status().copied.includes('samples.jsonl'))
  assert.equal(fs.existsSync(f.lock), false)
})

test('rejects local and remote binary substitutions before launch', async t => {
  for (const remote of [false, true]) {
    const f = fixture(t, remote ? { remoteHash: '0'.repeat(64) } : {})
    if (!remote)
      f.options.binarySHA256 = '0'.repeat(64)
    await assert.rejects(runAndroidBenchmark(f.options, { run: f.run, lock: f.lock }))
    assert.equal(f.commands.some(args => args[1] === "'sh'"), false)
    assert.equal(fs.existsSync(f.lock), false)
  }
})

test('rejects a copied measurement with wrong provenance or incomplete sample counts', async t => {
  for (const field of ['provenance.json', 'status.json', 'measurement.json']) {
    const f = fixture(t, { files: { [field]: {} } })
    await assert.rejects(runAndroidBenchmark(f.options, { run: f.run, lock: f.lock }))
    assert.equal(f.status().state, 'incomplete')
    assert.equal(fs.existsSync(f.lock), false)
  }
})

test('interruption never declares success or starts a sampler before launch', async t => {
  const f = fixture(t)
  await assert.rejects(runAndroidBenchmark(f.options, { run: f.run, lock: f.lock, interrupted: () => true }))
  assert.equal(f.commands.some(args => args[1] === "'sh'"), false)
  assert.equal(fs.existsSync(f.lock), false)
})

test('does not accept a complete report after its journal lost or altered samples', async t => {
  for (const journal of ['', '{}\n', '{}']) {
    const f = fixture(t, { files: { 'samples.jsonl': journal } })
    await assert.rejects(runAndroidBenchmark(f.options, { run: f.run, lock: f.lock }))
    assert.equal(f.status().state, 'incomplete')
  }
})

test('keeps slow samples rather than restarting to obtain a passing set', async t => {
  const f = fixture(t)
  for (const sample of f.files['measurement.json'].series[0].samples.slice(0, 6))
    sample.elapsedMs = 500
  f.files['samples.jsonl'] = f.files['measurement.json'].series.flatMap(item => item.samples.map(sample => JSON.stringify({ scenario: item.scenario, sample }))).join('\n') + '\n'
  const result = await runAndroidBenchmark(f.options, { run: f.run, lock: f.lock })
  assert.equal(result.timingPassed, false)
  assert.equal(f.status().state, 'complete')
  assert.equal(f.commands.filter(args => args[1] === "'sh'").length, 1)
})

test('collects the 1000-device commit benchmark without treating it as online convergence', async t => {
  const f = fixture(t)
  f.options.benchmark = 'large-commit'
  const series = { scenario: 'large-commit', context: { devices: 1000 },
    samples: Array.from({ length: 100 }, (_, index) => ({ run: index + 1, elapsedMs: 10, commitBytes: 1000, ok: true })) }
  f.files['measurement.json'].series = [series]
  f.files['status.json'].samples = 100
  f.files['samples.jsonl'] = series.samples.map(sample => JSON.stringify({ scenario: series.scenario, sample })).join('\n') + '\n'
  const result = await runAndroidBenchmark(f.options, { run: f.run, lock: f.lock })
  assert.equal(result.timingPassed, true)
  assert.equal(result.results.length, 1)
  assert.equal(result.results[0].scenario, 'large-commit')
})

test('uses the remote exit receipt rather than a failed adb transport status', async t => {
  const f = fixture(t, { launchCode: 1, receipt: '0\n' })
  const result = await runAndroidBenchmark(f.options, { run: f.run, lock: f.lock })
  assert.equal(result.timingPassed, true)
  assert.equal(f.status().exitCode, 0)
  assert.equal(fs.existsSync(f.lock), false)
})

test('cancellation after launch retains evidence but cannot report a completed collection', async t => {
  const f = fixture(t)
  let interrupted = false
  const run = async args => {
    const result = await f.run(args)
    if (args[1] === "'sh'")
      interrupted = true
    return result
  }
  await assert.rejects(runAndroidBenchmark(f.options, { run, lock: f.lock, interrupted: () => interrupted }))
  assert.equal(f.status().state, 'incomplete')
  assert.equal(f.status().copied.length, 4)
  assert.equal(fs.existsSync(f.lock), false)
})

test('a device lock rejects a new host before any binary upload or execution', async t => {
  const f = fixture(t)
  const run = async args => {
    const result = await f.run(args)
    if (args[1] === "'mkdir'" && args.at(-1) === "'/data/local/tmp/xim-e2ee-qa.lock'")
      return { code: 1, stdout: '' }
    return result
  }
  await assert.rejects(runAndroidBenchmark(f.options, { run, lock: f.lock }))
  assert.equal(f.commands.some(args => args[0] === 'push' || args[1] === "'sh'" || args[1] === "'rmdir'"), false)
  assert.equal(fs.existsSync(f.lock), false)
})

test('does not remove either device lock directory when remote exit is unknown', async t => {
  const f = fixture(t, { receiptMissing: true })
  await assert.rejects(runAndroidBenchmark(f.options, { run: f.run, lock: f.lock }))
  assert.equal(f.commands.some(args => args[1] === "'rmdir'"), false)
  assert.equal(fs.existsSync(f.lock), true)
})

test('releases only its token then the empty device lock after confirming exit', async t => {
  const f = fixture(t)
  await runAndroidBenchmark(f.options, { run: f.run, lock: f.lock })
  const manifest = JSON.parse(fs.readFileSync(path.join(f.options.directory, 'host-manifest.json')))
  const removes = f.commands.filter(args => args[1] === "'rmdir'")
  assert.deepEqual(removes.map(args => args[2]), [shellQuote(manifest.deviceToken), "'/data/local/tmp/xim-e2ee-qa.lock'"])
  assert.ok(f.commands.indexOf(removes[0]) > f.commands.findIndex(args => args[1] === "'cat'"))
  assert.equal(fs.existsSync(f.lock), false)
})

test('an uncertain device-lock release is not retried or reported as complete', async t => {
  const f = fixture(t)
  const run = async args => {
    const result = await f.run(args)
    if (args[1] === "'rmdir'")
      return { code: 1, stdout: '' }
    return result
  }
  await assert.rejects(runAndroidBenchmark(f.options, { run, lock: f.lock }))
  assert.equal(f.commands.filter(args => args[1] === "'rmdir'").length, 1)
  assert.equal(f.status().state, 'incomplete')
  assert.equal(fs.existsSync(f.lock), true)
})
