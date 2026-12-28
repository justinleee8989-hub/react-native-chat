#!/usr/bin/env node
// Packages the XIM macOS app: an Electron.app template, the app resources (desktop/stage.cjs, then
// `release.mjs stage`), renamed to XIM, signed inside out with the Developer ID under the
// hardened runtime, and (with --notary-profile) notarized and stapled, with a notarized dmg.
//
//   node package.mjs --template <Electron.app or an earlier XIM.app> --resources <dir> --out <new dir>
//                    [--identity "Developer ID Application: …"] [--bundle-id com.forgelab.xim.desktop]
//                    [--name XIM] [--notary-profile <keychain profile>]
//
// The template must be the Electron the resources were tested with (electronVersion below; the
// script checks its Info.plist), unpacked from the official electron-v<version>-darwin-arm64.zip
// (an earlier XIM.app will not do: its fuses are already flipped and its app is already packed).
// The resources go into Resources/app.asar, whose header hash is written to Info.plist, and the
// Electron fuses are flipped before signing: the signed app cannot be run as plain Node, with
// NODE_OPTIONS or with an inspector, and loads only its own, unmodified app.asar
// (docs/openim/FRONTEND_SECURITY_REVIEW_2026-12-24.md, 中-1).
// Keep --bundle-id and the resources' productName as released: the Keychain item that wraps the
// device key and the userData directory depend on them, and an update must match the signature
// of the installed app.
// Notarization uses a notarytool keychain profile the release person creates once:
//   xcrun notarytool store-credentials <profile> --apple-id <id> --team-id <team>
// (it asks for an app-specific password itself; this script never sees it).

import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, rmSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { versionPattern } from '../desktop/version.cjs'

const here = dirname(fileURLToPath(import.meta.url))
const entitlements = join(here, 'entitlements.plist')
/** The Electron the resources were tested with, on the Mac and on Windows (package-win.mjs). */
export const electronVersion = '45.8.2'

function fail (message) {
  console.error(`desktop-package: ${message}`)
  process.exit(1)
}

function run (command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: 'utf8', ...options })
  if (result.status !== 0)
    fail(`${basename(command)} ${args.filter(a => !a.startsWith('/')).slice(0, 3).join(' ')} failed:\n${(result.stderr || result.stdout || '').slice(-2000)}`)
  return result.stdout + result.stderr
}

function plist (file, ...commands) {
  return execFileSync('/usr/libexec/PlistBuddy', [...commands.flatMap(c => ['-c', c]), file], { encoding: 'utf8' }).trim()
}

function plistSet (file, key, value) {
  const has = spawnSync('/usr/libexec/PlistBuddy', ['-c', `Print :${key}`, file]).status === 0
  plist(file, has ? `Set :${key} ${value}` : `Add :${key} string ${value}`)
}

function parseArgs (argv) {
  const flags = {}
  for (let i = 0; i < argv.length; i += 2) {
    if (!argv[i].startsWith('--') || i + 1 >= argv.length)
      fail(`unexpected ${argv[i]}`)
    flags[argv[i].slice(2)] = argv[i + 1]
  }
  return flags
}

/** Helper apps are found by name: "<executable> Helper (Renderer).app" and so on. */
export function helperName (helper, oldName, newName) {
  return helper.startsWith(`${oldName} Helper`) ? newName + helper.slice(oldName.length) : null
}

export function helperBundleID (bundleID, helper) {
  const kind = helper.match(/Helper(?: \((\w+)\))?\.app$/)?.[1]
  return `${bundleID}.helper${kind ? '.' + kind.toLowerCase() : ''}`
}

/**
 * The fuses every XIM build ships with, Mac and Windows (package-win.mjs). Cookie encryption and
 * file:// privileges are left as they are: changing either alters what existing installs keep in
 * their profile or how pages load.
 */
export function desktopFuses (FuseV1Options) {
  return {
    [FuseV1Options.RunAsNode]: false,
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
    [FuseV1Options.EnableNodeCliInspectArguments]: false,
    [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
    [FuseV1Options.OnlyLoadAppFromAsar]: true,
  }
}

/** The Info.plist value Electron checks app.asar against: SHA-256 of the archive's header. */
export function asarIntegrity (headerString) {
  return { 'Resources/app.asar': { algorithm: 'SHA256', hash: createHash('sha256').update(headerString).digest('hex') } }
}

/** Packs the staged resources into Resources/app.asar and records its integrity in Info.plist. */
async function packApp (resources, contents, info) {
  const archive = join(contents, 'Resources', 'app.asar')
  // Loaded here, not at the top: the release scripts and tests import this module without packing.
  const asar = await import('@electron/asar')
  await asar.createPackageWithOptions(resources, archive, { unpack: '*.node' })
  const [[file, { algorithm, hash }]] = Object.entries(asarIntegrity(asar.getRawHeader(archive).headerString))
  spawnSync('/usr/libexec/PlistBuddy', ['-c', 'Delete :ElectronAsarIntegrity', info])
  plist(info, 'Add :ElectronAsarIntegrity dict', `Add ":ElectronAsarIntegrity:${file}" dict`,
    `Add ":ElectronAsarIntegrity:${file}:algorithm" string ${algorithm}`, `Add ":ElectronAsarIntegrity:${file}:hash" string ${hash}`)
}

async function flipFuses (app) {
  const fuses = await import('@electron/fuses')
  // The signature is replaced right after (sign), so the ad-hoc one need not be redone here.
  await fuses.flipFuses(app, { version: fuses.FuseVersion.V1, resetAdHocDarwinSignature: false, ...desktopFuses(fuses.FuseV1Options) })
}

async function assemble (flags) {
  const template = resolve(flags.template ?? fail('--template is required'))
  const resources = resolve(flags.resources ?? fail('--resources is required'))
  const out = resolve(flags.out ?? fail('--out is required'))
  const name = flags.name || 'XIM'
  const bundleID = flags['bundle-id'] || 'com.forgelab.xim.desktop'
  if (!/^[A-Za-z][A-Za-z0-9 ]{0,31}$/.test(name) || !/^[a-z][a-z0-9.-]+$/i.test(bundleID))
    fail('--name or --bundle-id is not valid')
  if (!template.endsWith('.app') || !existsSync(join(template, 'Contents', 'Info.plist')))
    fail('--template must be an Electron .app')
  if (existsSync(join(template, 'Contents', 'Resources', 'app.asar')) || existsSync(join(template, 'Contents', 'Resources', 'app')))
    fail('--template must be the plain Electron.app from the official zip, not an earlier XIM.app')
  const templateVersion = plist(join(template, 'Contents', 'Info.plist'), 'Print :CFBundleVersion')
  if (templateVersion !== electronVersion)
    fail(`--template is Electron ${templateVersion}; the resources were tested with ${electronVersion}`)
  const pkg = JSON.parse(readFileSync(join(resources, 'package.json'), 'utf8'))
  if (!versionPattern.test(pkg.version ?? '') || !existsSync(join(resources, 'web', 'index.html')))
    fail('--resources must be a staged resource directory with a release version')
  if (!pkg.ximUpdates?.url)
    console.warn('desktop-package: these resources have no self-update (release.mjs stage); the app will not update itself')
  if (existsSync(out))
    fail(`${out} exists; give a new directory`)
  mkdirSync(out, { recursive: true })
  const app = join(out, `${name}.app`)
  run('/usr/bin/ditto', [template, app])
  const contents = join(app, 'Contents')
  const info = join(contents, 'Info.plist')
  const oldName = plist(info, 'Print :CFBundleExecutable')

  // Resources: the staged app instead of the template's.
  rmSync(join(contents, 'Resources', 'app'), { recursive: true, force: true })
  rmSync(join(contents, 'Resources', 'default_app.asar'), { force: true })
  await packApp(resources, contents, info)

  // The executable carries the product's name (Electron also takes "packaged" from it).
  if (oldName !== name)
    renameSync(join(contents, 'MacOS', oldName), join(contents, 'MacOS', name))
  for (const [key, value] of [['CFBundleExecutable', name], ['CFBundleName', name], ['CFBundleDisplayName', name],
    ['CFBundleIdentifier', bundleID], ['CFBundleShortVersionString', pkg.version], ['CFBundleVersion', pkg.version]])
    plistSet(info, key, value)
  const frameworks = join(contents, 'Frameworks')
  for (const helper of readdirSync(frameworks).filter(f => f.endsWith('.app'))) {
    const renamed = helperName(helper, oldName, name)
    if (!renamed)
      continue
    const from = join(frameworks, helper)
    const to = join(frameworks, renamed)
    if (renamed !== helper) {
      renameSync(join(from, 'Contents', 'MacOS', helper.replace(/\.app$/, '')), join(from, 'Contents', 'MacOS', renamed.replace(/\.app$/, '')))
      renameSync(from, to)
    }
    const helperInfo = join(to, 'Contents', 'Info.plist')
    plistSet(helperInfo, 'CFBundleExecutable', renamed.replace(/\.app$/, ''))
    plistSet(helperInfo, 'CFBundleName', renamed.replace(/\.app$/, ''))
    plistSet(helperInfo, 'CFBundleIdentifier', helperBundleID(bundleID, renamed))
  }
  // Packed, integrity recorded and fused in one place: whoever assembles an app gets all three.
  await flipFuses(app)
  return { app, out, name, version: pkg.version }
}

/** Every piece of code in the bundle, deepest first, so each is signed before what contains it. */
function codeInside (app) {
  const found = []
  const walk = dir => {
    for (const entry of readdirSync(dir)) {
      const path = join(dir, entry)
      const stat = lstatSync(path)
      if (stat.isSymbolicLink())
        continue
      if (stat.isDirectory()) {
        walk(path)
        if (entry.endsWith('.app') || entry.endsWith('.framework'))
          found.push(path)
      } else if (entry.endsWith('.dylib') || entry.endsWith('.node') || ((stat.mode & 0o111) && isMachO(path))) {
        found.push(path)
      }
    }
  }
  walk(join(app, 'Contents', 'Frameworks'))
  return found.sort((a, b) => b.split('/').length - a.split('/').length)
}

function isMachO (file) {
  const head = Buffer.alloc(4)
  const fd = openSync(file, 'r')
  try {
    if (readSync(fd, head, 0, 4, 0) < 4)
      return false
  } finally {
    closeSync(fd)
  }
  return [0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe, 0xcafebabe].includes(head.readUInt32BE(0))
}

function sign (app, identity) {
  const base = ['--force', '--options', 'runtime', '--timestamp', '--sign', identity]
  for (const code of codeInside(app))
    run('/usr/bin/codesign', code.endsWith('.app') ? [...base, '--entitlements', entitlements, code] : [...base, code])
  run('/usr/bin/codesign', [...base, '--entitlements', entitlements, app])
  run('/usr/bin/codesign', ['--verify', '--deep', '--strict', app])
  const details = run('/usr/bin/codesign', ['-dvv', app])
  if (!/^Authority=Developer ID Application: /m.test(details))
    fail('the app is not signed with a Developer ID Application certificate')
}

function notarize (file, profile) {
  console.log(`notarizing ${basename(file)} (this takes a few minutes)`)
  const output = run('/usr/bin/xcrun', ['notarytool', 'submit', file, '--keychain-profile', profile, '--wait'])
  if (!/status: Accepted/.test(output))
    fail(`notarization did not succeed:\n${output.slice(-1500)}\nsee: xcrun notarytool log <id> --keychain-profile ${profile}`)
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  const flags = parseArgs(process.argv.slice(2))
  const identity = flags.identity || 'Developer ID Application'
  const { app, out, name, version } = await assemble(flags)
  sign(app, identity)
  console.log(`signed ${app}`)
  if (flags['notary-profile']) {
    const profile = flags['notary-profile']
    const zip = join(out, `${name}-${version}-notarize.zip`)
    run('/usr/bin/ditto', ['-c', '-k', '--keepParent', app, zip])
    notarize(zip, profile)
    rmSync(zip)
    run('/usr/bin/xcrun', ['stapler', 'staple', app])
    run('/usr/sbin/spctl', ['--assess', '--type', 'execute', '-vv', app])
    const stage = join(out, 'dmg')
    mkdirSync(stage)
    run('/usr/bin/ditto', [app, join(stage, `${name}.app`)])
    execFileSync('/bin/ln', ['-s', '/Applications', join(stage, 'Applications')])
    const dmg = join(out, `${name}-${version}-arm64.dmg`)
    run('/usr/bin/hdiutil', ['create', '-volname', name, '-srcfolder', stage, '-fs', 'HFS+', '-format', 'ULFO', dmg])
    rmSync(stage, { recursive: true })
    run('/usr/bin/codesign', ['--force', '--timestamp', '--sign', identity, dmg])
    notarize(dmg, profile)
    run('/usr/bin/xcrun', ['stapler', 'staple', dmg])
    console.log(`notarized and stapled: ${app} and ${dmg}`)
  } else {
    console.log('not notarized (no --notary-profile): fine for local testing, not for distribution')
  }
  console.log(`next: node release.mjs upload ${app} --channel <channel>`)
}
