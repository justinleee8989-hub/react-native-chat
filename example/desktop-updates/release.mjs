#!/usr/bin/env node
// XIM desktop release (self-update). Three steps around the existing macOS signing and
// notarization, which this script does not do:
//
//   node release.mjs stage <resources-dir> --feed <url>
//       Adds self-update to a resource directory made by desktop/stage.cjs (not yet signed):
//       the updater, its preload part, electron-updater, and the feed URL in package.json.
//       --publisher "<certificate CN>" (Windows, once signed) names who must sign this app and its
//       updates for it to update itself.
//       --feed is the chat API's feed for one channel, e.g.
//       https://chat.example.com/app_update/desktop/production/
//   (sign and notarize the app with these resources as usual)
//   node release.mjs upload <XIM.app> [--channel production] [--arch arm64]
//       Checks the app is signed by a Developer ID, zips it, uploads the zip, its blockmap (for
//       differential downloads) and its feed as latest-mac.<version>.yml. Nothing changes for
//       users yet.
//   node release.mjs publish <version> [--channel production]
//       Makes that version the feed (latest-mac.yml): running apps download it.
//
// Windows (installer from package-win.mjs, next to its .blockmap and latest.yml):
//   node release.mjs upload <XIM-Setup-<version>-x64.exe> --platform windows [--channel production]
//       Uploads the installer, its blockmap and its feed as latest.<version>.yml. The installer's
//       https address is also what the version table's "windows" row gives as the download.
//   node release.mjs publish <version> --platform windows [--channel production]
//       Makes it latest.yml. Only apps signed by a publisher update themselves, and only to an
//       installer signed by that same publisher (electron-updater checks).
//
// Uses the admin token `yarn app-update login` keeps (~/.xim-release/admin-token, or
// XIM_ADMIN_TOKEN). XIM_ADMIN_URL (default http://127.0.0.1:10009) and XIM_CHAT_URL (default
// http://127.0.0.1:10008). Prints no token.

import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync, cpSync, createReadStream, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { versionPattern } from '../desktop/version.cjs'

const here = dirname(fileURLToPath(import.meta.url))
const adminURL = (process.env.XIM_ADMIN_URL || 'http://127.0.0.1:10009').replace(/\/$/, '')
const chatURL = (process.env.XIM_CHAT_URL || 'http://127.0.0.1:10008').replace(/\/$/, '')
const tokenFile = join(homedir(), '.xim-release', 'admin-token')
const channelPattern = /^[a-z0-9][a-z0-9_-]{0,31}$/

function fail (message) {
  console.error(`desktop-release: ${message}`)
  process.exit(1)
}

function parseArgs (argv) {
  const flags = {}
  const positional = []
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith('--')) {
      positional.push(argv[i])
      continue
    }
    if (i + 1 >= argv.length)
      fail(`${argv[i]} needs a value`)
    flags[argv[i].slice(2)] = argv[++i]
  }
  return { flags, positional }
}

/** Each platform's feed file: electron-updater reads latest-mac.yml on macOS, latest.yml on Windows. */
export function feedName (platform) {
  if (platform === undefined || platform === 'mac')
    return 'latest-mac'
  if (platform === 'windows')
    return 'latest'
  throw new Error('--platform must be mac or windows')
}

/** The --platform flag's feed file, or a usage error. */
function feedOf (flags) {
  try {
    return feedName(flags.platform)
  } catch (error) {
    fail(error.message)
  }
}

function channelOf (flags) {
  const channel = flags.channel || 'production'
  if (!channelPattern.test(channel))
    fail('--channel is not a channel name')
  return channel
}

function token () {
  const value = process.env.XIM_ADMIN_TOKEN || (existsSync(tokenFile) ? readFileSync(tokenFile, 'utf8').trim() : '')
  if (!value)
    fail('no admin token: run `yarn app-update login` in example (or set XIM_ADMIN_TOKEN)')
  return value
}

/** The production dependencies the updater needs at run time, from this project's node_modules. */
function runtimeModules () {
  const seen = new Set()
  const visit = name => {
    if (seen.has(name))
      return
    const dir = join(here, 'node_modules', name)
    if (!existsSync(join(dir, 'package.json')))
      fail(`${name} is not installed: run yarn install in desktop-updates`)
    seen.add(name)
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
    for (const dep of Object.keys(pkg.dependencies || {}))
      visit(dep)
  }
  visit('electron-updater')
  return [...seen]
}

const { validFeedURL, validPublisherName } = createRequire(import.meta.url)('./updater.cjs')

/** A feed the app accepts (updater.cjs), and the feed of one channel on the chat server. */
export function feedURLValid (value) {
  return validFeedURL(value) && /\/app_update\/desktop\/[a-z0-9][a-z0-9_-]{0,31}\/$/.test(new URL(value).pathname)
}

function stage (dir, flags) {
  const root = resolve(dir)
  if (!feedURLValid(flags.feed))
    fail('--feed must be the https feed of one channel, ending in /app_update/desktop/<channel>/')
  if (flags.publisher !== undefined && !validPublisherName(flags.publisher))
    fail('--publisher must be the common name (CN) of the Windows signing certificate')
  // platforms.cjs: the self-updating main.cjs hands the shell's platform list to the updater.
  for (const file of ['main.cjs', 'shell.cjs', 'origin.cjs', 'platforms.cjs', 'e2ee/preload.cjs', 'package.json', 'web/index.html'])
    if (!existsSync(join(root, file)))
      fail(`${root} is not a resource directory from desktop/stage.cjs (no ${file})`)
  if (existsSync(join(root, 'updates')) || existsSync(join(root, 'node_modules')))
    fail(`${root} already has updates or node_modules: stage a new directory`)
  if (root.split('/').some(part => part.endsWith('.app')))
    fail('stage the resource directory before it goes into a signed app')
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  if (!versionPattern.test(pkg.version ?? ''))
    fail(`package.json has no release version (${pkg.version})`)
  mkdirSync(join(root, 'updates'))
  cpSync(join(here, 'updater.cjs'), join(root, 'updates', 'updater.cjs'))
  writeFileSync(join(root, 'main.cjs'), readFileSync(join(here, 'main.cjs')))
  appendFileSync(join(root, 'e2ee', 'preload.cjs'), '\n' + readFileSync(join(here, 'preload-updates.cjs'), 'utf8'))
  for (const name of runtimeModules())
    cpSync(join(here, 'node_modules', name), join(root, 'node_modules', name), { recursive: true, verbatimSymlinks: false })
  // publisherName: the Windows app updates itself only when it and the update are signed by it.
  const ximUpdates = flags.publisher ? { url: flags.feed, publisherName: flags.publisher } : { url: flags.feed }
  writeFileSync(join(root, 'package.json'), JSON.stringify({ ...pkg, ximUpdates }, null, 2) + '\n')
  console.log(`staged self-update into ${root} (version ${pkg.version}, feed ${flags.feed})`)
  console.log('next: sign and notarize the app with these resources, then `node release.mjs upload <XIM.app>`')
}

function plist (app, key) {
  return execFileSync('/usr/libexec/PlistBuddy', ['-c', `Print :${key}`, join(app, 'Contents', 'Info.plist')]).toString().trim()
}

function checkSigned (app) {
  try {
    execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', app], { stdio: 'ignore' })
  } catch {
    fail(`${app} does not pass codesign --verify --deep --strict`)
  }
  // codesign writes its details to stderr.
  const { stdout, stderr } = spawnSync('/usr/bin/codesign', ['-dvv', app], { encoding: 'utf8' })
  const authority = (stdout + stderr).match(/^Authority=(Developer ID Application: .+)$/m)?.[1]
  if (!authority)
    fail(`${app} is not signed with a Developer ID Application certificate; it could not update itself`)
  return authority
}

async function sha512 (file) {
  const hash = createHash('sha512')
  for await (const chunk of createReadStream(file))
    hash.update(chunk)
  return hash.digest('base64')
}

/** latest-mac.yml as electron-updater's generic provider reads it. */
export function feedYAML ({ version, file, sha512: sum, size, releaseDate }) {
  return [
    `version: ${version}`,
    'files:',
    `  - url: ${file}`,
    `    sha512: ${sum}`,
    `    size: ${size}`,
    `path: ${file}`,
    `sha512: ${sum}`,
    `releaseDate: '${releaseDate}'`,
    '',
  ].join('\n')
}

// Content-defined blocks: a block ends where a rolling hash of the bytes before it says so, so the
// blocks of unchanged content come out the same however much changed before them. Two releases
// share blocks only if they were cut alike: these numbers stay as they are.
const blockMin = 8 * 1024
const blockMask = 32 * 1024 - 1
const blockMax = 128 * 1024
const gear = (() => {
  const table = new Uint32Array(256)
  let state = 0x12345678
  for (let i = 0; i < 256; i++) {
    state ^= state << 13
    state ^= state >>> 17
    state ^= state << 5
    table[i] = state >>> 0
  }
  return table
})()

/**
 * The zip's blockmap (gzipped JSON, as electron-updater reads it): with the previous release's,
 * an app that has that release's zip downloads only the blocks it lacks. Between two builds of the
 * same Electron, that is mostly the web build, a few MB of the ~120 MB zip.
 */
export function blockMap (bytes) {
  const checksums = []
  const sizes = []
  for (let start = 0; start < bytes.length;) {
    const limit = Math.min(start + blockMax, bytes.length)
    let end = Math.min(start + blockMin, bytes.length)
    for (let hash = 0; end < limit;) {
      hash = ((hash << 1) + gear[bytes[end++]]) >>> 0
      if ((hash & blockMask) === 0)
        break
    }
    checksums.push(createHash('sha256').update(bytes.subarray(start, end)).digest('base64'))
    sizes.push(end - start)
    start = end
  }
  return gzipSync(JSON.stringify({ version: '2', files: [{ name: 'file', offset: 0, checksums, sizes }] }))
}

async function uploadFile (channel, name, path, type) {
  const form = new FormData()
  form.append('channel', channel)
  form.append('name', name)
  form.append('file', new Blob([readFileSync(path)], { type }), name)
  const response = await fetch(`${adminURL}/app_update/desktop/upload`, {
    method: 'POST', headers: { token: token(), operationID: `desktop-release-${Date.now()}` }, body: form,
  })
  const result = await response.json().catch(() => ({ errCode: response.status }))
  if (!response.ok || result.errCode)
    fail(`upload ${name}: ${result.errDlt || result.errMsg || `HTTP ${response.status}`}`)
}

/** The staged package.json inside a packaged app: in Resources/app.asar, or Resources/app before it. */
export async function stagedPackage (app) {
  const resources = join(app, 'Contents', 'Resources')
  if (existsSync(join(resources, 'app.asar'))) {
    const { extractFile } = await import('@electron/asar')
    return JSON.parse(extractFile(join(resources, 'app.asar'), 'package.json').toString('utf8'))
  }
  return JSON.parse(readFileSync(join(resources, 'app', 'package.json'), 'utf8'))
}

async function upload (appPath, flags) {
  const app = resolve(appPath)
  if (!app.endsWith('.app') || !lstatSync(app).isDirectory())
    fail('give the signed XIM.app')
  const channel = channelOf(flags)
  const arch = flags.arch || 'arm64'
  if (!['arm64', 'x64'].includes(arch))
    fail('--arch must be arm64 or x64')
  const version = plist(app, 'CFBundleShortVersionString')
  if (!versionPattern.test(version))
    fail(`the app's version ${version} is not a release version`)
  const pkg = await stagedPackage(app)
  if (pkg.version !== version || !pkg.ximUpdates?.url)
    fail('the app was not staged with self-update (release.mjs stage), or its versions differ')
  const authority = checkSigned(app)
  const work = mkdtempSync(join(tmpdir(), 'xim-desktop-'))
  try {
    const file = `XIM-${version}-${arch}-mac.zip`
    const zip = join(work, file)
    // ditto keeps the signature and extended attributes the way Squirrel.Mac expects.
    execFileSync('/usr/bin/ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', app, zip])
    const feed = feedYAML({ version, file, sha512: await sha512(zip), size: statSync(zip).size, releaseDate: new Date().toISOString() })
    writeFileSync(join(work, 'feed.yml'), feed)
    writeFileSync(`${zip}.blockmap`, blockMap(readFileSync(zip)))
    console.log(`uploading ${file} (${(statSync(zip).size / 1048576).toFixed(1)} MB, ${authority}) to ${channel}`)
    await uploadFile(channel, file, zip, 'application/zip')
    // Without it the update still works, as a full download.
    await uploadFile(channel, `${file}.blockmap`, `${zip}.blockmap`, 'application/octet-stream')
    await uploadFile(channel, `latest-mac.${version}.yml`, join(work, 'feed.yml'), 'text/yaml')
    console.log(`uploaded; to ship it:  node release.mjs publish ${version} --channel ${channel}`)
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

/**
 * Checks the Windows installer against the latest.yml electron-builder wrote next to it: same
 * version, names this installer, same sha512 and size.
 */
export function checkWindowsFeed (feed, { version, file, sha512: sum, size }) {
  const value = key => feed.match(new RegExp(`^${key}: '?([^'\\n]+)'?$`, 'm'))?.[1]
  if (value('version') !== version || value('path') !== file || value('sha512') !== sum)
    return 'latest.yml is not for this installer (version, path or sha512 differ)'
  if (!new RegExp(`^ {4}size: ${size}$`, 'm').test(feed))
    return 'latest.yml gives another size'
  return null
}

async function uploadWindows (installerPath, flags) {
  const installer = resolve(installerPath)
  const channel = channelOf(flags)
  const file = basename(installer)
  const version = file.match(/^XIM-Setup-(.+)-x64\.exe$/)?.[1]
  if (!version || !versionPattern.test(version) || !statSync(installer).isFile())
    fail('give the XIM-Setup-<version>-x64.exe package-win.mjs made')
  const blockmap = `${installer}.blockmap`
  const feedFile = join(dirname(installer), 'latest.yml')
  if (!existsSync(blockmap) || !existsSync(feedFile))
    fail('the installer\'s .blockmap and latest.yml must be next to it (package-win.mjs with a staged feed)')
  const feed = readFileSync(feedFile, 'utf8')
  const problem = checkWindowsFeed(feed, { version, file, sha512: await sha512(installer), size: statSync(installer).size })
  if (problem)
    fail(problem)
  console.log(`uploading ${file} (${(statSync(installer).size / 1048576).toFixed(1)} MB) to ${channel}`)
  await uploadFile(channel, file, installer, 'application/octet-stream')
  await uploadFile(channel, `${file}.blockmap`, blockmap, 'application/octet-stream')
  await uploadFile(channel, `latest.${version}.yml`, feedFile, 'text/yaml')
  console.log(`uploaded: ${chatURL}/app_update/desktop/${channel}/${file}`)
  console.log(`to ship it to self-updating (signed) apps:  node release.mjs publish ${version} --platform windows --channel ${channel}`)
}

async function publish (version, flags) {
  if (!versionPattern.test(version ?? ''))
    fail('give the version to publish')
  const channel = channelOf(flags)
  const name = feedOf(flags)
  const response = await fetch(`${chatURL}/app_update/desktop/${channel}/${name}.${version}.yml`)
  if (!response.ok)
    fail(`${version} is not uploaded to ${channel} (HTTP ${response.status})`)
  const feed = await response.text()
  if (!feed.startsWith(`version: ${version}\n`))
    fail('the uploaded feed is not for that version')
  // The zip (Mac) or installer (Windows) the feed names.
  const artifact = feed.match(/^path: (.+)$/m)?.[1]
  const head = await fetch(`${chatURL}/app_update/desktop/${channel}/${artifact}`, { method: 'HEAD' })
  if (!head.ok)
    fail(`${artifact} is missing on the server`)
  const work = mkdtempSync(join(tmpdir(), 'xim-desktop-'))
  try {
    writeFileSync(join(work, `${name}.yml`), feed)
    await uploadFile(channel, `${name}.yml`, join(work, `${name}.yml`), 'text/yaml')
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
  console.log(`${channel} now serves ${version}; running apps download it within hours and install it when they quit or restart`)
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  const [command, ...rest] = process.argv.slice(2)
  const { flags, positional } = parseArgs(rest)
  if (command === 'stage')
    stage(positional[0] ?? fail('give the resource directory'), flags)
  else if (command === 'upload' && feedOf(flags) === 'latest')
    await uploadWindows(positional[0] ?? fail('give the Windows installer'), flags)
  else if (command === 'upload')
    await upload(positional[0] ?? fail('give the signed XIM.app'), flags)
  else if (command === 'publish')
    await publish(positional[0], flags)
  else
    fail('commands: stage <resources-dir> --feed <url> | upload <XIM.app> [--channel] [--arch] | upload <XIM-Setup.exe> --platform windows [--channel] | publish <version> [--platform] [--channel]')
}

