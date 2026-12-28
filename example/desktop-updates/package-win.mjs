#!/usr/bin/env node
// Packages the XIM Windows app (x64) on this Mac, without Wine: @electron/packager makes XIM.exe
// from Electron and the app resources (desktop/stage.cjs, then `release.mjs stage`), writing the
// icon and version details with resedit; electron-builder then wraps that folder in a per-user
// NSIS installer with its native makensis.
//
// As on the Mac (package.mjs; FRONTEND_SECURITY_REVIEW_2026-12-24.md 高-2, 中-1): Electron 45, the
// resources packed into resources\app.asar, whose header hash @electron/packager writes into XIM.exe
// (resource INTEGRITY/ELECTRONASAR), and the Electron fuses flipped in XIM.exe before the installer
// is made (and before any signing): no ELECTRON_RUN_AS_NODE, NODE_OPTIONS or --inspect, and only the
// verified app.asar loads. A release build started with --remote-debugging-port and the like quits
// at once (desktop/debug-switches.cjs, part of the staged shell).
//
//   node package-win.mjs --resources <dir> --out <new dir> [--icon <png or ico>]
//
// Keep the app ID and the product name as released: Windows ties notifications to the app ID
// (the shell sets the same one) and the user data folder %APPDATA%\XIM, which holds the device
// keys' DPAPI wrapping (Local State), to the product name. The installer leaves that folder when
// the app is uninstalled, so a reinstall reads the same keys.
//
// No Authenticode signing yet: Windows SmartScreen warns on first start, and the app does not
// update itself (updater.cjs needs a signed build naming its publisher). Electron and the NSIS
// tools are downloaded once into the shared caches (ELECTRON_CACHE, ELECTRON_BUILDER_CACHE).

import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const require = createRequire(import.meta.url)
const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z]+(?:[.-][0-9A-Za-z]+)*)?$/
/** The Electron the resources were tested with; the Mac app uses the same. */
export const electronVersion = '45.8.2'
/** Same as the shell's windowsAppID (desktop/shell.cjs) and the Mac bundle ID. */
export const appID = 'com.forgelab.xim.desktop'
export const productName = 'XIM'

function fail (message) {
  console.error(`desktop-package-win: ${message}`)
  process.exit(1)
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

/**
 * An .ico of PNG images (Windows Vista and later read PNG entries), largest last as Windows
 * expects none in particular. `images` is [size, png bytes] pairs, size 1–256.
 */
export function icoFrom (images) {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(images.length, 4)
  const entries = []
  let offset = 6 + 16 * images.length
  for (const [size, png] of images) {
    if (!Number.isInteger(size) || size < 1 || size > 256 || png.readUInt32BE(0) !== 0x89504e47)
      throw new Error('icon images must be PNGs of 1 to 256 pixels')
    const entry = Buffer.alloc(16)
    entry.writeUInt8(size === 256 ? 0 : size, 0)
    entry.writeUInt8(size === 256 ? 0 : size, 1)
    entry.writeUInt16LE(1, 4)
    entry.writeUInt16LE(32, 6)
    entry.writeUInt32LE(png.length, 8)
    entry.writeUInt32LE(offset, 12)
    offset += png.length
    entries.push(entry)
  }
  return Buffer.concat([header, ...entries, ...images.map(([, png]) => png)])
}

/** A square PNG (the app icon) as an .ico, resized with macOS sips. */
function icoFromPNG (png, work) {
  const images = [16, 24, 32, 48, 64, 128, 256].map(size => {
    const file = join(work, `icon-${size}.png`)
    execFileSync('/usr/bin/sips', ['-s', 'format', 'png', '-z', String(size), String(size), png, '--out', file], { stdio: 'ignore' })
    return [size, readFileSync(file)]
  })
  const ico = join(work, 'XIM.ico')
  writeFileSync(ico, icoFrom(images))
  return ico
}

/** Same as the Mac's (package.mjs desktopFuses); cookie encryption and file:// privileges stay as released. */
export function desktopFuses (FuseV1Options) {
  return {
    [FuseV1Options.RunAsNode]: false,
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
    [FuseV1Options.EnableNodeCliInspectArguments]: false,
    [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
    [FuseV1Options.OnlyLoadAppFromAsar]: true,
  }
}

/** What Electron on Windows checks app.asar against: XIM.exe's INTEGRITY/ELECTRONASAR resource. */
export function asarIntegrityResource (headerString) {
  return [{ file: 'resources\\app.asar', alg: 'SHA256', value: createHash('sha256').update(headerString).digest('hex') }]
}

/** The INTEGRITY/ELECTRONASAR resource of a Windows executable, parsed, or null. */
async function integrityResourceOf (exe) {
  const ResEdit = await import('resedit')
  const resources = ResEdit.NtExecutableResource.from(ResEdit.NtExecutable.from(readFileSync(exe)))
  const entry = resources.entries.find(e => e.type === 'INTEGRITY' && e.id === 'ELECTRONASAR')
  return entry ? JSON.parse(Buffer.from(entry.bin).toString('utf8')) : null
}

/** The NSIS installer and its update feed, as electron-builder makes them. */
export function builderConfig ({ version, feedURL, icon, output }) {
  return {
    appId: appID,
    productName,
    electronVersion,
    directories: { output },
    // The NSIS bundle with an Apple Silicon makensis (3.12); the default one is Intel only and
    // needs Rosetta on this Mac.
    toolsets: { nsis: '1.2.1' },
    win: {
      target: [{ target: 'nsis', arch: ['x64'] }],
      icon,
      // XIM.exe already carries its icon and version details (resedit); this step needs Wine.
      signAndEditExecutable: false,
    },
    nsis: {
      oneClick: true,
      perMachine: false,
      // The device keys live in %APPDATA%\XIM: an uninstall must not take them.
      deleteAppDataOnUninstall: false,
      shortcutName: productName,
      artifactName: `XIM-Setup-${version}-x64.\${ext}`,
      differentialPackage: true,
    },
    // latest.yml and the installer's blockmap for electron-updater (release.mjs uploads them).
    publish: feedURL ? [{ provider: 'generic', url: feedURL }] : null,
  }
}

async function main (flags) {
  const resources = resolve(flags.resources ?? fail('--resources is required'))
  const out = resolve(flags.out ?? fail('--out is required'))
  const pkg = JSON.parse(readFileSync(join(resources, 'package.json'), 'utf8'))
  if (!versionPattern.test(pkg.version ?? '') || !existsSync(join(resources, 'web', 'index.html')) || !existsSync(join(resources, 'main.cjs')))
    fail('--resources must be a staged resource directory with a release version')
  if (!existsSync(join(resources, 'debug-switches.cjs')))
    fail('--resources must hold the current shell (desktop/stage.cjs), with debug-switches.cjs')
  if (pkg.productName !== productName)
    fail(`the resources' productName must stay ${productName} (it names the user data folder)`)
  const feedURL = pkg.ximUpdates?.url
  if (!feedURL)
    console.warn('desktop-package-win: these resources have no self-update (release.mjs stage); the app will not update itself')
  if (existsSync(out))
    fail(`${out} exists; give a new directory`)
  mkdirSync(out, { recursive: true })
  const work = mkdtempSync(join(out, '.work-'))
  try {
    const iconSource = resolve(flags.icon || join(here, '..', 'assets', 'images', 'icon.png'))
    const icon = extname(iconSource).toLowerCase() === '.ico' ? iconSource : icoFromPNG(iconSource, work)

    const { packager } = require('@electron/packager')
    const [appDirectory] = await packager({
      dir: resources,
      out: join(work, 'packaged'),
      platform: 'win32',
      arch: 'x64',
      electronVersion,
      name: productName,
      executableName: productName,
      appVersion: pkg.version,
      buildVersion: pkg.version,
      // Otherwise Electron's own (GitHub) stays in XIM.exe's details.
      appCopyright: `Copyright © ${new Date().getFullYear()} ${productName}`,
      icon,
      // The staged resources are the app as it is, packed into app.asar (native modules, if any,
      // unpacked beside it); no pruning (it would drop electron-updater, which the staged
      // package.json does not list), nothing else added.
      asar: { unpack: '*.node' },
      prune: false,
      derefSymlinks: false,
      ignore: [],
      overwrite: false,
      win32metadata: {
        CompanyName: productName,
        ProductName: productName,
        FileDescription: productName,
        InternalName: productName,
        OriginalFilename: `${productName}.exe`,
      },
      download: process.env.ELECTRON_CACHE ? { cacheRoot: process.env.ELECTRON_CACHE } : undefined,
    })
    const exe = join(appDirectory, `${productName}.exe`)
    const archive = join(appDirectory, 'resources', 'app.asar')
    if (!existsSync(exe) || !existsSync(archive))
      fail('the packaged app is incomplete')
    if (existsSync(join(appDirectory, 'resources', 'app')) || existsSync(join(appDirectory, 'resources', 'default_app.asar')))
      fail('the packaged app has resources beside app.asar (resources\\app or Electron\'s default app)')
    const asar = require('@electron/asar')
    if (!asar.listPackage(archive).some(file => file.replace(/\\/g, '/') === '/web/index.html'))
      fail('app.asar has no web/index.html')
    // Electron refuses to start if this does not match the archive (EnableEmbeddedAsarIntegrityValidation).
    const integrity = await integrityResourceOf(exe)
    if (JSON.stringify(integrity) !== JSON.stringify(asarIntegrityResource(asar.getRawHeader(archive).headerString)))
      fail(`XIM.exe's asar integrity does not match app.asar: ${JSON.stringify(integrity)}`)

    // Fuses: after resedit (packager), before the installer takes XIM.exe and before signing.
    const { flipFuses, getCurrentFuseWire, FuseV1Options, FuseVersion } = require('@electron/fuses')
    const wanted = desktopFuses(FuseV1Options)
    await flipFuses(exe, { version: FuseVersion.V1, ...wanted })
    const wire = await getCurrentFuseWire(exe)
    for (const [fuse, on] of Object.entries(wanted)) {
      // The wire holds ASCII '1' (on) and '0' (off).
      if (wire[fuse] !== (on ? 0x31 : 0x30))
        fail(`fuse ${FuseV1Options[fuse]} did not flip`)
    }
    console.log(`packaged ${exe} (app.asar with integrity, fuses flipped)`)

    const { build, Platform, Arch } = require('electron-builder')
    await build({
      targets: Platform.WINDOWS.createTarget('nsis', Arch.x64),
      prepackaged: appDirectory,
      projectDir: resources,
      publish: 'never',
      config: builderConfig({ version: pkg.version, feedURL, icon, output: out }),
    })
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
  const installer = join(out, `XIM-Setup-${pkg.version}-x64.exe`)
  if (!existsSync(installer))
    fail(`no installer in ${out}: ${readdirSync(out).join(', ')}`)
  console.log(`installer ${installer} (unsigned: SmartScreen warns on first start)`)
  console.log(`next: node release.mjs upload ${basename(installer)} … --platform windows (see APP_UPDATES.md)`)
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain)
  await main(parseArgs(process.argv.slice(2)))
