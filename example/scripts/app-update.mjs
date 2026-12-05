#!/usr/bin/env node
// 热更新 release script: export, sign, upload and register an update in one command. What it
// registers is a draft; nothing reaches a device until `status <id> published`.
// The private key stays on this machine (or in CI); the server only ever gets signed bytes.
// See docs/openim/APP_UPDATES.md for the rules on what may ship this way.
//
//   yarn app-update login                                   ask for the admin account, keep its token
//   yarn app-update publish --platform ios|android|all [--channel production] [--message "…"]
//                           [--urgent] [--rollout 100]      export, sign, upload, register (draft)
//                           [--export-dir <dir>]           publish an existing `expo export` of one platform instead
//   yarn app-update rollback --platform ios|android|all [--runtime-version …]   signed rollBackToEmbedded (draft)
//   yarn app-update republish <id> [--message "…"]          the same JS and assets under a new id (draft)
//   yarn app-update status <id> draft|published|paused
//   yarn app-update rollout <id> <0-100>
//   yarn app-update list [--platform …] [--channel …] [--runtime-version …]
//
// Environment: XIM_ADMIN_URL (default http://127.0.0.1:10009), XIM_ADMIN_TOKEN (else the token
// `login` kept), XIM_UPDATES_PRIVATE_KEY (default ~/.xim-release/code-signing/private-key.pem).
// The export inlines EXPO_PUBLIC_* variables: use the same values as the build being updated.

import { execFileSync } from 'node:child_process'
import { createHash, createPrivateKey, randomUUID, sign, verify, X509Certificate } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, extname, join, relative, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

const project = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const home = join(homedir(), '.xim-release')
const tokenFile = join(home, 'admin-token')
const adminURL = (process.env.XIM_ADMIN_URL || 'http://127.0.0.1:10009').replace(/\/$/, '')
const keyPath = resolve(process.env.XIM_UPDATES_PRIVATE_KEY || join(home, 'code-signing', 'private-key.pem'))
const certPath = join(project, 'certs', 'certificate.pem')
const keyID = 'main'
// Relative to the manifest URL, as chat pkg/appupdate requires: chat-api can sit under a path
// prefix (https://host/chat-api/) that an absolute path would drop.
const assetPath = 'assets/'

const mime = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml',
  ttf: 'font/ttf', otf: 'font/otf', woff: 'font/woff', woff2: 'font/woff2', wav: 'audio/wav', mp3: 'audio/mpeg',
  mp4: 'video/mp4', json: 'application/json', html: 'text/html', css: 'text/css', js: 'application/javascript',
}

function fail (message) {
  console.error(`app-update: ${message}`)
  process.exit(1)
}

function parseArgs (argv) {
  const flags = {}
  const positional = []
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (!arg.startsWith('--')) {
      positional.push(arg)
      continue
    }
    const name = arg.slice(2)
    if (name === 'urgent') {
      flags.urgent = true
      continue
    }
    if (i + 1 >= argv.length)
      fail(`--${name} needs a value`)
    flags[name] = argv[++i]
  }
  return { flags, positional }
}

function platforms (value) {
  if (value === 'all')
    return ['ios', 'android']
  if (value === 'ios' || value === 'android')
    return [value]
  fail('--platform must be ios, android or all')
}

function token () {
  const value = process.env.XIM_ADMIN_TOKEN || (existsSync(tokenFile) ? readFileSync(tokenFile, 'utf8').trim() : '')
  if (!value)
    fail('no admin token: run `yarn app-update login` (or set XIM_ADMIN_TOKEN)')
  return value
}

async function admin (path, body, isForm = false) {
  const response = await fetch(`${adminURL}${path}`, {
    method: 'POST',
    headers: { token: token(), operationID: `app-update-${Date.now()}`, ...(isForm ? {} : { 'Content-Type': 'application/json' }) },
    body: isForm ? body : JSON.stringify(body),
  })
  const result = await response.json().catch(() => ({ errCode: response.status, errMsg: response.statusText }))
  if (!response.ok || result.errCode)
    fail(`${path}: ${result.errDlt || result.errMsg || `HTTP ${response.status}`} (${result.errCode})`)
  return result.data
}

/** The private key, refused if it sits inside a repository, where it could be committed. */
function privateKey () {
  if (!existsSync(keyPath))
    fail(`no private key at ${keyPath} (set XIM_UPDATES_PRIVATE_KEY)`)
  // Through symlinks, so the check sees where the key really is.
  const real = realpathSync(keyPath)
  try {
    const top = execFileSync('git', ['-C', dirname(real), 'rev-parse', '--show-toplevel'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()
    if (top)
      fail(`the private key must not be inside a git repository (${top})`)
  } catch {}
  return createPrivateKey(readFileSync(real))
}

/** Signs exactly these bytes, and checks the app's certificate accepts the signature. */
function signBody (key, body) {
  const signature = sign('sha256', Buffer.from(body), key)
  const cert = new X509Certificate(readFileSync(certPath))
  if (!verify('sha256', Buffer.from(body), cert.publicKey, signature))
    fail(`the private key does not match ${relative(project, certPath)}, the certificate the app is built with`)
  return `sig="${signature.toString('base64')}", keyid="${keyID}", alg="rsa-v1_5-sha256"`
}

function runtimeVersion (platform) {
  const out = execFileSync('npx', ['expo-updates', 'runtimeversion:resolve', '--platform', platform], { cwd: project, stdio: ['ignore', 'pipe', 'inherit'] })
  const value = JSON.parse(out.toString()).runtimeVersion
  if (!value)
    fail(`could not resolve the ${platform} runtime version`)
  return value
}

/**
 * The public app config (what `Constants.expoConfig` reads). An app running an update takes it
 * from the manifest's extra.expoClient, as with EAS; without it expoConfig is null there.
 */
function publicConfig () {
  const out = execFileSync('npx', ['expo', 'config', '--type', 'public', '--json'], { cwd: project, stdio: ['ignore', 'pipe', 'inherit'] })
  return JSON.parse(out.toString())
}

async function upload (file, contentType) {
  const data = readFileSync(file)
  const sha256 = createHash('sha256').update(data).digest('hex')
  const form = new FormData()
  form.append('contentType', contentType)
  form.append('sha256', sha256)
  form.append('file', new Blob([data], { type: contentType }), sha256)
  const stored = await admin('/app_update/asset/upload', form, true)
  if (stored.key !== sha256)
    fail(`upload of ${file} was stored as ${stored.key}`)
  return stored
}

async function register (entry, key) {
  const signature = signBody(key, entry.body)
  const { update: saved } = await admin('/app_update/register', { ...entry, signature })
  console.log(`registered ${saved.kind} ${saved.id} (${saved.platform}, ${saved.channel}, runtime ${saved.runtimeVersion}) as a draft`)
  console.log(`  publish it:  yarn app-update status ${saved.id} published`)
  return saved
}

async function publish (flags) {
  const key = privateKey()
  const channel = flags.channel || 'production'
  const rollout = flags.rollout === undefined ? 100 : Number(flags.rollout)
  if (!Number.isInteger(rollout) || rollout < 0 || rollout > 100)
    fail('--rollout must be 0 to 100')
  for (const [name, value] of Object.entries(process.env).filter(([name]) => name.startsWith('EXPO_PUBLIC_')))
    console.log(`  ${name}=${value}`)
  const given = flags['export-dir'] && resolve(flags['export-dir'])
  if (given && flags.platform === 'all')
    fail('--export-dir takes one platform')
  const expoClient = publicConfig()
  for (const platform of platforms(flags.platform)) {
    const rv = runtimeVersion(platform)
    const out = given || mkdtempSync(join(tmpdir(), `app-update-${platform}-`))
    try {
      if (given) {
        console.log(`publishing the ${platform} export in ${out} (runtime ${rv}); it must come from this commit`)
      } else {
        console.log(`exporting ${platform} (runtime ${rv})`)
        execFileSync('npx', ['expo', 'export', '--platform', platform, '--output-dir', out], { cwd: project, stdio: 'inherit' })
      }
      const meta = JSON.parse(readFileSync(join(out, 'metadata.json'), 'utf8')).fileMetadata[platform]
      const bundle = await upload(join(out, meta.bundle), 'application/javascript')
      const assets = []
      for (const asset of meta.assets) {
        const ext = asset.ext.replace(/^\./, '')
        const contentType = mime[ext.toLowerCase()] || 'application/octet-stream'
        const stored = await upload(join(out, asset.path), contentType)
        // The same image at two paths is one asset.
        if (!assets.some(a => a.key === stored.key))
          assets.push({ hash: stored.hash, key: stored.key, contentType, fileExtension: `.${ext}`, url: assetPath + stored.key })
      }
      const id = randomUUID()
      const manifest = {
        id,
        createdAt: new Date().toISOString(),
        runtimeVersion: rv,
        launchAsset: { hash: bundle.hash, key: bundle.key, contentType: 'application/javascript', fileExtension: '.bundle', url: assetPath + bundle.key },
        assets,
        metadata: {},
        extra: { expoClient, ...(flags.urgent ? { urgent: true } : {}) },
      }
      await register({ id, kind: 'update', channel, platform, runtimeVersion: rv, body: JSON.stringify(manifest), message: flags.message || '', rolloutPercent: rollout }, key)
    } finally {
      if (!given)
        rmSync(out, { recursive: true, force: true })
    }
  }
}

async function rollback (flags) {
  const key = privateKey()
  for (const platform of platforms(flags.platform)) {
    const rv = flags['runtime-version'] || runtimeVersion(platform)
    const body = JSON.stringify({ type: 'rollBackToEmbedded', parameters: { commitTime: new Date().toISOString() } })
    await register({ id: randomUUID(), kind: 'rollback', channel: flags.channel || 'production', platform, runtimeVersion: rv, body, message: flags.message || 'roll back to the build\'s own JavaScript' }, key)
  }
}

/**
 * An old update again, under a new id and time: a device ignores a manifest older than what it
 * runs, so serving the old entry itself would not bring back devices on a newer one.
 */
async function republish (id, flags) {
  if (!id)
    fail('republish needs the id of an update')
  const key = privateKey()
  const { update: old } = await admin('/app_update/get', { id })
  if (old.kind !== 'update')
    fail(`${id} is a ${old.kind}, not an update`)
  const manifest = JSON.parse(old.body)
  manifest.id = randomUUID()
  manifest.createdAt = new Date().toISOString()
  await register({
    id: manifest.id, kind: 'update', channel: old.channel, platform: old.platform, runtimeVersion: old.runtimeVersion,
    body: JSON.stringify(manifest), message: flags.message || `republish of ${id}`, rolloutPercent: 100,
  }, key)
}

async function list (flags) {
  const data = await admin('/app_update/list', { platform: flags.platform || '', channel: flags.channel || '', runtimeVersion: flags['runtime-version'] || '', pagination: { pageNumber: 1, showNumber: 50 } })
  console.log(`${data.total} entries`)
  for (const u of data.updates ?? [])
    console.log([u.id, u.kind, u.platform, u.channel, u.status, `${u.rolloutPercent}%`, `ok ${u.launchSuccess}`, `failed ${u.launchFailure}`, new Date(u.commitTime).toISOString(), u.runtimeVersion.slice(0, 12), u.message].join('  '))
}

function ask (question, hidden = false) {
  return new Promise(done => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true })
    if (hidden) {
      // Nothing of the password is echoed.
      rl._writeToOutput = text => {
        if (text.includes(question))
          process.stdout.write(question)
      }
    }
    rl.question(question, answer => {
      rl.close()
      if (hidden)
        process.stdout.write('\n')
      done(answer)
    })
  })
}

async function login () {
  if (!process.stdin.isTTY)
    fail('login asks for the password on a terminal')
  const account = (await ask('admin account: ')).trim()
  const password = await ask('password: ', true)
  const response = await fetch(`${adminURL}/account/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', operationID: `app-update-login-${Date.now()}` },
    // As the admin web sends it: the server compares the password as given.
    body: JSON.stringify({ account, password, version: 'app-update-script' }),
  })
  const result = await response.json()
  if (!response.ok || result.errCode || !result.data?.adminToken)
    fail(`login failed: ${result.errMsg || response.status}`)
  mkdirSync(home, { recursive: true, mode: 0o700 })
  writeFileSync(tokenFile, result.data.adminToken, { mode: 0o600 })
  chmodSync(tokenFile, 0o600)
  console.log(`signed in as ${result.data.adminAccount}; token kept in ${tokenFile}`)
}

const [command, ...rest] = process.argv.slice(2)
const { flags, positional } = parseArgs(rest)
switch (command) {
  case 'login': await login(); break
  case 'publish': await publish(flags); break
  case 'rollback': await rollback(flags); break
  case 'republish': await republish(positional[0], flags); break
  case 'list': await list(flags); break
  case 'status':
    if (!['draft', 'published', 'paused'].includes(positional[1]))
      fail('status <id> draft|published|paused')
    await admin('/app_update/status', { id: positional[0], status: positional[1] })
    console.log(`${positional[0]} is now ${positional[1]}`)
    break
  case 'rollout': {
    const percent = Number(positional[1])
    if (!Number.isInteger(percent) || percent < 0 || percent > 100)
      fail('rollout <id> <0-100>')
    await admin('/app_update/rollout', { id: positional[0], percent })
    console.log(`${positional[0]} now reaches ${percent}% of devices`)
    break
  }
  default:
    fail('commands: login, publish, rollback, republish, status, rollout, list')
}
