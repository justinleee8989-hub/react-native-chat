import assert from 'node:assert/strict'
import test from 'node:test'
import { appID, builderConfig, electronVersion, icoFrom, productName } from './package-win.mjs'

const png = size => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(size)])

test('the icon is an .ico of PNG images, 256 written as 0', () => {
  const ico = icoFrom([[16, png(4)], [256, png(8)]])
  assert.deepEqual([ico.readUInt16LE(0), ico.readUInt16LE(2), ico.readUInt16LE(4)], [0, 1, 2])
  assert.deepEqual([ico[6], ico[7], ico[22], ico[23]], [16, 16, 0, 0])
  assert.equal(ico.readUInt32LE(6 + 12), 6 + 32)
  assert.equal(ico.readUInt32LE(22 + 12), 6 + 32 + 12)
  assert.equal(ico.length, 6 + 32 + 12 + 16)
  assert.throws(() => icoFrom([[300, png(1)]]))
  assert.throws(() => icoFrom([[16, Buffer.alloc(8)]]))
})

test('a per-user installer that keeps the user data and names the shell\'s app ID', () => {
  const config = builderConfig({ version: '1.0.20', feedURL: 'https://chat.example.com/app_update/desktop/test/', icon: '/i.ico', output: '/out' })
  assert.equal(config.appId, appID)
  assert.equal(appID, 'com.forgelab.xim.desktop')
  assert.equal(config.productName, productName)
  assert.equal(config.electronVersion, electronVersion)
  assert.equal(config.nsis.perMachine, false)
  assert.equal(config.nsis.deleteAppDataOnUninstall, false)
  assert.equal(config.nsis.artifactName, 'XIM-Setup-1.0.20-x64.${ext}')
  assert.equal(config.win.signAndEditExecutable, false)
  assert.deepEqual(config.toolsets, { nsis: '1.2.1' })
  assert.deepEqual(config.publish, [{ provider: 'generic', url: 'https://chat.example.com/app_update/desktop/test/' }])
  assert.equal(builderConfig({ version: '1.0.20', icon: '/i.ico', output: '/out' }).publish, null)
})

test('the shell and the installer agree on the app ID', async () => {
  const { createRequire } = await import('node:module')
  assert.equal(createRequire(import.meta.url)('../desktop/shell.cjs').windowsAppID, appID)
})

test('the Windows app gets the Mac app\'s fuses: no Node, no inspector, only its own app.asar', async () => {
  const { desktopFuses } = await import('./package-win.mjs')
  const { FuseV1Options } = await import('@electron/fuses')
  assert.deepEqual(desktopFuses(FuseV1Options), {
    [FuseV1Options.RunAsNode]: false,
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
    [FuseV1Options.EnableNodeCliInspectArguments]: false,
    [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
    [FuseV1Options.OnlyLoadAppFromAsar]: true,
  })
  assert.equal(electronVersion, '45.8.2')
})

test('the asar integrity resource names resources\\app.asar and the SHA-256 of its header', async () => {
  const { asarIntegrityResource } = await import('./package-win.mjs')
  const { createHash } = await import('node:crypto')
  const header = '{"files":{"main.cjs":{"size":1,"offset":"0"}}}'
  assert.deepEqual(asarIntegrityResource(header), [
    { file: 'resources\\app.asar', alg: 'SHA256', value: createHash('sha256').update(header).digest('hex') },
  ])
})

test('the staged shell quits on debugging switches', async () => {
  const { createRequire } = await import('node:module')
  const { readFileSync } = await import('node:fs')
  const stage = readFileSync(new URL('../desktop/stage.cjs', import.meta.url), 'utf8')
  assert.match(stage, /'debug-switches\.cjs'/)
  const { debuggingSwitches } = createRequire(import.meta.url)('../desktop/debug-switches.cjs')
  assert.ok(debuggingSwitches.includes('remote-debugging-port'))
})
