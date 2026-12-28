import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { createRequire } from 'node:module'
import test from 'node:test'
import { gunzipSync } from 'node:zlib'
import { blockMap, feedURLValid, feedYAML } from './release.mjs'

test('the feed URL is one channel of the chat API, over https', () => {
  assert.ok(feedURLValid('https://chat.example.com/app_update/desktop/production/'))
  assert.ok(!feedURLValid('https://chat.example.com/app_update/desktop/'))
  assert.ok(!feedURLValid('http://chat.example.com/app_update/desktop/production/'))
  assert.ok(!feedURLValid('https://chat.example.com/app_update/desktop/Prod/'))
})

test('latest-mac.yml has what electron-updater reads', () => {
  const yml = feedYAML({ version: '1.0.1', file: 'XIM-1.0.1-arm64-mac.zip', sha512: 'abc==', size: 10, releaseDate: '2026-11-27T00:00:00.000Z' })
  assert.match(yml, /^version: 1\.0\.1\nfiles:\n {2}- url: XIM-1\.0\.1-arm64-mac\.zip\n {4}sha512: abc==\n {4}size: 10\npath: XIM-1\.0\.1-arm64-mac\.zip\n/)
})

test('a blockmap covers the zip and lets electron-updater download only what changed', () => {
  const { computeOperations, OperationKind } = createRequire(import.meta.url)('electron-updater/out/differentialDownloader/downloadPlanBuilder.js')
  const read = data => JSON.parse(gunzipSync(blockMap(data)).toString())
  const old = randomBytes(4 * 1024 * 1024)
  // Something inserted near the start and changed near the end, as a new web build does.
  const changed = Buffer.concat([old.subarray(0, 100_000), randomBytes(5000), old.subarray(100_000)])
  changed.fill(7, 3_000_000, 3_010_000)
  const [before, after] = [read(old), read(changed)]
  assert.equal(after.version, '2')
  assert.equal(after.files[0].name, 'file')
  assert.equal(after.files[0].sizes.reduce((sum, size) => sum + size, 0), changed.length)
  assert.ok(after.files[0].sizes.every((size, i, all) => size <= 128 * 1024 && (size >= 8 * 1024 || i === all.length - 1)))
  const downloaded = computeOperations(before, after, { info () {}, warn () {} })
    .filter(operation => operation.kind === OperationKind.DOWNLOAD)
    .reduce((sum, operation) => sum + operation.end - operation.start, 0)
  assert.ok(downloaded >= 15_000 && downloaded < 600_000, `downloads ${downloaded} of ${changed.length} bytes`)
  // The same bytes always give the same blocks.
  assert.deepEqual(read(changed), after)
})

test('helpers follow the executable name and get their own bundle IDs', async () => {
  const { helperBundleID, helperName } = await import('./package.mjs')
  assert.equal(helperName('Electron Helper (Renderer).app', 'Electron', 'XIM'), 'XIM Helper (Renderer).app')
  assert.equal(helperName('Electron Helper.app', 'Electron', 'XIM'), 'XIM Helper.app')
  assert.equal(helperName('Other.app', 'Electron', 'XIM'), null)
  assert.equal(helperBundleID('com.forgelab.xim.desktop', 'XIM Helper (GPU).app'), 'com.forgelab.xim.desktop.helper.gpu')
  assert.equal(helperBundleID('com.forgelab.xim.desktop', 'XIM Helper.app'), 'com.forgelab.xim.desktop.helper')
})

test('the packaged app cannot run as Node or under an inspector, and loads only its own app.asar', async () => {
  const { desktopFuses } = await import('./package.mjs')
  const { FuseV1Options } = await import('@electron/fuses')
  const fuses = desktopFuses(FuseV1Options)
  assert.equal(fuses[FuseV1Options.RunAsNode], false)
  assert.equal(fuses[FuseV1Options.EnableNodeOptionsEnvironmentVariable], false)
  assert.equal(fuses[FuseV1Options.EnableNodeCliInspectArguments], false)
  assert.equal(fuses[FuseV1Options.EnableEmbeddedAsarIntegrityValidation], true)
  assert.equal(fuses[FuseV1Options.OnlyLoadAppFromAsar], true)
  // Left as released: changing them would alter existing profiles or how pages load.
  assert.ok(!(FuseV1Options.EnableCookieEncryption in fuses))
  assert.ok(!(FuseV1Options.GrantFileProtocolExtraPrivileges in fuses))
})

test('app.asar integrity is the SHA-256 of its header, as Electron checks it', async () => {
  const { asarIntegrity } = await import('./package.mjs')
  const { createHash } = await import('node:crypto')
  const header = '{"files":{"main.cjs":{"size":1,"offset":"0"}}}'
  assert.deepEqual(asarIntegrity(header), {
    'Resources/app.asar': { algorithm: 'SHA256', hash: createHash('sha256').update(header).digest('hex') },
  })
})

test('upload reads the staged package.json from app.asar, and from Resources/app in older builds', async () => {
  const { stagedPackage } = await import('./release.mjs')
  const { createPackage } = await import('@electron/asar')
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import('node:fs')
  const { join } = await import('node:path')
  const { tmpdir } = await import('node:os')
  const root = mkdtempSync(join(tmpdir(), 'xim-staged-'))
  try {
    const pkg = { name: 'xim-desktop', version: '1.0.21', ximUpdates: { url: 'https://chat.example.com/app_update/desktop/test/' } }
    mkdirSync(join(root, 'staged'))
    writeFileSync(join(root, 'staged', 'package.json'), JSON.stringify(pkg))
    mkdirSync(join(root, 'New.app', 'Contents', 'Resources'), { recursive: true })
    await createPackage(join(root, 'staged'), join(root, 'New.app', 'Contents', 'Resources', 'app.asar'))
    assert.deepEqual(await stagedPackage(join(root, 'New.app')), pkg)
    mkdirSync(join(root, 'Old.app', 'Contents', 'Resources', 'app'), { recursive: true })
    writeFileSync(join(root, 'Old.app', 'Contents', 'Resources', 'app', 'package.json'), JSON.stringify(pkg))
    assert.deepEqual(await stagedPackage(join(root, 'Old.app')), pkg)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('each platform has its feed file, and a Windows feed must describe its installer', async () => {
  const { checkWindowsFeed, feedName } = await import('./release.mjs')
  assert.equal(feedName(undefined), 'latest-mac')
  assert.equal(feedName('mac'), 'latest-mac')
  assert.equal(feedName('windows'), 'latest')
  assert.throws(() => feedName('linux'), /--platform must be mac or windows/)
  const file = 'XIM-Setup-1.0.20-x64.exe'
  const feed = `version: 1.0.20\nfiles:\n  - url: ${file}\n    sha512: abc==\n    size: 1234\npath: ${file}\nsha512: abc==\nreleaseDate: '2026-12-24T00:00:00.000Z'\n`
  assert.equal(checkWindowsFeed(feed, { version: '1.0.20', file, sha512: 'abc==', size: 1234 }), null)
  assert.match(checkWindowsFeed(feed, { version: '1.0.21', file, sha512: 'abc==', size: 1234 }), /not for this installer/)
  assert.match(checkWindowsFeed(feed, { version: '1.0.20', file, sha512: 'other==', size: 1234 }), /not for this installer/)
  assert.match(checkWindowsFeed(feed, { version: '1.0.20', file, sha512: 'abc==', size: 1 }), /size/)
})
