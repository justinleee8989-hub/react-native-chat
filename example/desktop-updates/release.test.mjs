import assert from 'node:assert/strict'
import test from 'node:test'
import { feedURLValid, feedYAML } from './release.mjs'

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

test('helpers follow the executable name and get their own bundle IDs', async () => {
  const { helperBundleID, helperName } = await import('./package.mjs')
  assert.equal(helperName('Electron Helper (Renderer).app', 'Electron', 'XIM'), 'XIM Helper (Renderer).app')
  assert.equal(helperName('Electron Helper.app', 'Electron', 'XIM'), 'XIM Helper.app')
  assert.equal(helperName('Other.app', 'Electron', 'XIM'), null)
  assert.equal(helperBundleID('com.forgelab.xim.desktop', 'XIM Helper (GPU).app'), 'com.forgelab.xim.desktop.helper.gpu')
  assert.equal(helperBundleID('com.forgelab.xim.desktop', 'XIM Helper.app'), 'com.forgelab.xim.desktop.helper')
})
