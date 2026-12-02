const { spawn } = require('node:child_process')
const crypto = require('node:crypto')
const fs = require('node:fs')

const shellQuote = value => `'${String(value).replaceAll("'", "'\\''")}'`
const shell = (...args) => ['shell', ...args.map(shellQuote)]

// Closing adb is not proof that a remote benchmark exited. Never kill a child on
// timeout/output overflow and then allow another sampler to start.
function adbTransport (executable, serial) {
  return args => new Promise(resolve => {
    const child = spawn(executable, ['-s', serial, ...args], { stdio: ['ignore', 'pipe', 'pipe'], shell: false })
    const chunks = []
    let bytes = 0
    let overflow = false
    child.stdout.on('data', chunk => {
      bytes += chunk.length
      if (bytes <= 1024 * 1024)
        chunks.push(chunk)
      else
        overflow = true
    })
    child.stderr.resume()
    child.once('error', () => resolve({ code: null, stdout: '', overflow: false }))
    child.once('close', code => resolve({ code, stdout: overflow ? '' : Buffer.concat(chunks).toString('utf8'), overflow }))
  })
}

async function digest (file) {
  const hash = crypto.createHash('sha256')
  for await (const chunk of fs.createReadStream(file))
    hash.update(chunk)
  return hash.digest('hex')
}

function save (file, value) {
  const handle = fs.openSync(file, 'wx', 0o600)
  try {
    fs.writeFileSync(handle, `${JSON.stringify(value)}\n`)
    fs.fsyncSync(handle)
    return fs.fstatSync(handle)
  } finally {
    fs.closeSync(handle)
  }
}

function readText (file) {
  const stat = fs.lstatSync(file)
  if (!stat.isFile() || stat.size > 1024 * 1024)
    throw new Error('Invalid QA evidence file')
  return fs.readFileSync(file, 'utf8')
}

function readJSON (file) {
  return JSON.parse(readText(file))
}

function exitCode (text) {
  if (typeof text !== 'string' || !/^(0|[1-9][0-9]{0,2})\n?$/.test(text))
    return undefined
  const code = Number(text)
  return code <= 255 ? code : undefined
}

function launchScript (remote, sourceSHA256, description) {
  // The receipt is published only after the benchmark has returned. A transport
  // error without this receipt leaves the machine lock in place for inspection.
  return [
    'umask 077',
    `${shellQuote(`${remote}/sampler`)} ${shellQuote(`${remote}/result`)} ${shellQuote(sourceSHA256)} ${shellQuote(description)}`,
    'result=$?',
    `printf '%s\\n' "$result" > ${shellQuote(`${remote}/exit.tmp`)}`,
    `mv ${shellQuote(`${remote}/exit.tmp`)} ${shellQuote(`${remote}/exit`)}`,
    'exit "$result"',
  ].join('\n')
}

module.exports = { adbTransport, digest, exitCode, launchScript, readJSON, readText, save, shell, shellQuote }
