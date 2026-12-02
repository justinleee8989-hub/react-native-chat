const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const zlib = require('node:zlib')

/** The Web app runs the patched OpenIM SDK (github.com/justinleee8989-hub/openim-sdk-core), not
 * the wasm in @openim/wasm-client-sdk: login sync must repair a conversation table that a page
 * reload left incomplete. The build is vendored gzipped next to the wasm_exec.js of the Go that
 * built it, and the lock pins both.
 */
const vendor = path.resolve(__dirname, '../vendor/openim-wasm')
const lockFile = path.join(vendor, 'lock.json')
const digest = bytes => crypto.createHash('sha256').update(bytes).digest('hex')

function readPatchedOpenIMWasm () {
  const lock = JSON.parse(fs.readFileSync(lockFile, 'utf8'))
  const wasm = zlib.gunzipSync(fs.readFileSync(path.join(vendor, 'openIM.wasm.gz')))
  const exec = fs.readFileSync(path.join(vendor, 'wasm_exec.js'))
  if (digest(wasm) !== lock.wasmSha256 || digest(exec) !== lock.wasmExecSha256)
    throw new Error('The vendored OpenIM wasm does not match vendor/openim-wasm/lock.json')
  return { wasm, exec, lock }
}

/** Vendors a build: `node scripts/openim-wasm.cjs <openim-sdk-core checkout> <go root>` after
 * `GOOS=js GOARCH=wasm go build -trimpath -ldflags "-s -w" -o _output/openIM.wasm wasm/cmd/main.go`.
 */
function vendorBuild (checkout, goRoot) {
  const { execFileSync } = require('node:child_process')
  const git = (...args) => execFileSync('git', ['-C', checkout, ...args], { encoding: 'utf8' }).trim()
  if (git('status', '--porcelain', '--untracked-files=no')) throw new Error('Commit the SDK change before vendoring its build')
  const wasm = fs.readFileSync(path.join(checkout, '_output/openIM.wasm'))
  const exec = fs.readFileSync(path.join(goRoot, 'lib/wasm/wasm_exec.js'))
  const go = execFileSync(path.join(goRoot, 'bin/go'), ['env', 'GOVERSION'], { encoding: 'utf8' }).trim()
  fs.mkdirSync(vendor, { recursive: true })
  fs.writeFileSync(path.join(vendor, 'openIM.wasm.gz'), zlib.gzipSync(wasm, { level: 9 }))
  fs.writeFileSync(path.join(vendor, 'wasm_exec.js'), exec)
  const lock = {
    repository: 'https://github.com/justinleee8989-hub/openim-sdk-core',
    branch: git('rev-parse', '--abbrev-ref', 'HEAD'),
    commit: git('rev-parse', 'HEAD'),
    go,
    wasmSha256: digest(wasm),
    wasmExecSha256: digest(exec),
  }
  fs.writeFileSync(lockFile, JSON.stringify(lock, null, 2) + '\n')
  console.log(`Vendored OpenIM wasm ${lock.commit} (${go})`)
}

if (require.main === module) {
  const [checkout, goRoot] = process.argv.slice(2)
  if (!checkout || !goRoot) throw new Error('Usage: node scripts/openim-wasm.cjs <openim-sdk-core checkout> <go root>')
  vendorBuild(path.resolve(checkout), path.resolve(goRoot))
}

module.exports = { readPatchedOpenIMWasm }
