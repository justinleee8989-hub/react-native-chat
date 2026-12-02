const crypto = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { isDeepStrictEqual } = require('node:util')
const { adbTransport, digest, exitCode, launchScript, readJSON, readText, save, shell } = require('./e2ee-android-transport.cjs')
const { evaluateSeries } = require('./e2ee-performance.cjs')

const benchmarks = { text: ['text-encrypt', 'text-decrypt'], 'large-commit': ['large-commit'] }
const evidence = ['provenance.json', 'samples.jsonl', 'status.json', 'measurement.json']
const machineLock = path.join(os.tmpdir(), 'xim-e2ee-android-qa.lock')
const deviceLock = '/data/local/tmp/xim-e2ee-qa.lock'
const sha256 = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)

function validate (options) {
  if (!options || !Object.hasOwn(benchmarks, options.benchmark)
    || !['adb', 'binary', 'directory'].every(key => typeof options[key] === 'string' && path.isAbsolute(options[key]))
    || typeof options.serial !== 'string' || !/^[a-zA-Z0-9_.:-]{1,128}$/.test(options.serial)
    || !sha256(options.sourceSHA256) || !sha256(options.binarySHA256))
    throw new Error('Invalid Android QA options')
  const stat = fs.lstatSync(options.binary)
  if (!stat.isFile() || stat.size < 64 || stat.size > 256 * 1024 * 1024)
    throw new Error('Invalid Android QA binary')
}

function arm64ELF (file) {
  const handle = fs.openSync(file, 'r')
  try {
    const header = Buffer.alloc(64)
    return fs.readSync(handle, header, 0, header.length, 0) === 64
      && header.subarray(0, 6).equals(Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1]))
      && header.readUInt16LE(18) === 183
  } finally {
    fs.closeSync(handle)
  }
}

function evaluateEvidence (directory, options, description) {
  const provenance = readJSON(path.join(directory, 'provenance.json'))
  const status = readJSON(path.join(directory, 'status.json'))
  const report = readJSON(path.join(directory, 'measurement.json'))
  const scenarios = benchmarks[options.benchmark]
  if (provenance.schema !== 1 || provenance.platform !== 'android' || provenance.architecture !== 'aarch64'
    || provenance.profile !== 'release' || provenance.sourceManifestSha256 !== options.sourceSHA256
    || provenance.deviceAndOS !== description || status.schema !== 1 || status.completed !== true
    || JSON.stringify(status.samples) !== JSON.stringify(options.benchmark === 'text' ? [100, 100] : 100)
    || report.schema !== 1 || !Array.isArray(report.series) || report.series.length !== scenarios.length
    || !report.series.every((series, index) => series.scenario === scenarios[index]))
    throw new Error('Android QA evidence is incomplete')
  const results = report.series.map(evaluateSeries)
  if (report.series.some(series => series.samples.some(sample => !sample.ok)))
    throw new Error('Completed Android QA report contains failed operations')
  const journal = readText(path.join(directory, 'samples.jsonl'))
  if (!journal.endsWith('\n'))
    throw new Error('Incomplete Android QA journal')
  const records = journal.slice(0, -1).split('\n').map(line => JSON.parse(line))
  const expected = report.series.flatMap(series => series.samples.map(sample => ({ scenario: series.scenario, sample })))
  if (!isDeepStrictEqual(records, expected))
    throw new Error('Android QA journal differs from its report')
  return { results, timingPassed: results.every(result => result.timingPassed) }
}

// This runner executes already-built core benchmarks only after the user has
// released the machine's verification window. It never builds or touches an app.
async function runAndroidBenchmark (options, dependencies = {}) {
  validate(options)
  const run = dependencies.run ?? adbTransport(options.adb, options.serial)
  const lock = dependencies.lock ?? machineLock
  const interrupted = dependencies.interrupted ?? (() => false)
  const remote = `/data/local/tmp/xim-e2ee-qa-${crypto.randomUUID()}`
  const deviceToken = `${deviceLock}/${path.posix.basename(remote)}`
  let deviceClaimed = false
  let tokenReady = false
  let releaseAttempted = false
  let deviceReleased = false
  let lockIdentity
  let created = false
  let mayBeRunning = false
  let confirmedExit
  const copied = []
  const requireCommand = async args => {
    const result = await run(args)
    if (result.code !== 0 || result.overflow)
      throw new Error('Android QA command failed')
    return result.stdout.trim()
  }
  const releaseDevice = async () => {
    // Remove only our empty ownership directory. An uncertain rmdir result must
    // not be retried against a parent another runner might already have claimed.
    if (!deviceClaimed || deviceReleased)
      return
    if (!tokenReady || releaseAttempted)
      throw new Error('Device QA lock requires inspection')
    releaseAttempted = true
    await requireCommand(shell('rmdir', deviceToken))
    await requireCommand(shell('rmdir', deviceLock))
    deviceReleased = true
  }
  try {
    lockIdentity = save(lock, { schema: 1, pid: process.pid, remote, deviceToken, directory: options.directory })
    fs.mkdirSync(options.directory, { mode: 0o700 })
    created = true
    const binary = path.join(options.directory, 'sampler')
    fs.copyFileSync(options.binary, binary, fs.constants.COPYFILE_EXCL)
    fs.chmodSync(binary, 0o600)
    if (!arm64ELF(binary) || await digest(binary) !== options.binarySHA256)
      throw new Error('QA binary identity mismatch')
    if (await requireCommand(['get-state']) !== 'device')
      throw new Error('Android QA device is unavailable')
    const abi = await requireCommand(shell('getprop', 'ro.product.cpu.abi'))
    const model = await requireCommand(shell('getprop', 'ro.product.model'))
    const release = await requireCommand(shell('getprop', 'ro.build.version.release'))
    const description = `${model} / Android ${release}`
    if (abi !== 'arm64-v8a' || !model || !release || Buffer.byteLength(description) > 160 || /[\x00-\x1f\x7f-\x9f]/.test(description))
      throw new Error('Unsupported Android QA device')
    save(path.join(options.directory, 'host-manifest.json'), {
      schema: 1, benchmark: options.benchmark, platform: 'android', binarySHA256: options.binarySHA256,
      sourceSHA256: options.sourceSHA256, deviceAndOS: description, remote, deviceToken,
      deviceSHA256: crypto.createHash('sha256').update(options.serial).digest('hex'),
    })
    if (interrupted())
      throw new Error('Android QA interrupted before launch')
    await requireCommand(shell('mkdir', '-m', '700', deviceLock))
    deviceClaimed = true
    await requireCommand(shell('mkdir', '-m', '700', deviceToken))
    tokenReady = true
    await requireCommand(shell('mkdir', '-m', '700', remote))
    await requireCommand(['push', binary, `${remote}/sampler`])
    await requireCommand(shell('chmod', '700', `${remote}/sampler`))
    const remoteHash = await requireCommand(shell('sha256sum', `${remote}/sampler`))
    if (remoteHash.split(/\s+/)[0] !== options.binarySHA256)
      throw new Error('Remote QA binary identity mismatch')
    if (interrupted())
      throw new Error('Android QA interrupted before launch')
    mayBeRunning = true
    // A nonzero adb exit is not sufficient to decide that the remote child died.
    await run(shell('sh', '-c', launchScript(remote, options.sourceSHA256, description)))
    const receipt = await run(shell('cat', `${remote}/exit`))
    confirmedExit = receipt.code === 0 && !receipt.overflow ? exitCode(receipt.stdout) : undefined
    if (confirmedExit === undefined)
      throw new Error('Remote QA process exit is unconfirmed')
    mayBeRunning = false
    for (const name of evidence) {
      // Never pull fixture databases, key material or arbitrary remote paths.
      const result = await run(['pull', `${remote}/result/${name}`, path.join(options.directory, name)])
      if (result.code === 0 && !result.overflow)
        copied.push(name)
    }
    if (confirmedExit !== 0 || interrupted() || copied.length !== evidence.length)
      throw new Error('Android QA sampling did not complete')
    const result = evaluateEvidence(options.directory, options, description)
    await releaseDevice()
    save(path.join(options.directory, 'host-status.json'), { state: 'complete', exitCode: confirmedExit, copied, ...result })
    return result
  } catch {
    if (created) {
      try {
        save(path.join(options.directory, 'host-status.json'), {
          state: mayBeRunning ? 'remote-exit-unconfirmed' : 'incomplete', copied,
          ...(confirmedExit === undefined ? {} : { exitCode: confirmedExit }),
        })
      } catch {
        // A missing status is incomplete; never replace evidence after a crash.
      }
    }
    throw new Error('Android QA incomplete; retain output and inspect the machine lock before retrying')
  } finally {
    if (!mayBeRunning && deviceClaimed && tokenReady && !releaseAttempted)
      await releaseDevice()
    if (lockIdentity && !mayBeRunning && (!deviceClaimed || deviceReleased)) {
      const current = fs.lstatSync(lock)
      if (current.ino !== lockIdentity.ino || current.dev !== lockIdentity.dev)
        throw new Error('QA lock changed; inspect it before another run')
      fs.unlinkSync(lock)
    }
  }
}

module.exports = { evaluateEvidence, runAndroidBenchmark }
