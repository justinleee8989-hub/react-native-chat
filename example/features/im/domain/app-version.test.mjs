import assert from 'node:assert/strict'
import test from 'node:test'
import { compareVersions, safeDownloadURL, upgradePrompt, validVersion } from './app-version.ts'

const store = 'https://apps.apple.com/app/id000000000'
const release = (version, force = false, extra = {}) => ({ version, url: store, text: 'notes', force, ...extra })

test('versions compare number by number', () => {
  assert.equal(compareVersions('1.10.0', '1.9.2'), 1)
  assert.equal(compareVersions('1.2', '1.2.0'), 0)
  assert.equal(compareVersions('v2.0.0', '1.99'), 1)
  assert.equal(compareVersions('1.0.0', '1.0.1'), -1)
  assert.ok(validVersion('1.2.3') && validVersion('v1.2') && !validVersion('latest') && !validVersion(''))
})

test('only store links and https downloads are opened', () => {
  assert.ok(safeDownloadURL(store))
  assert.ok(safeDownloadURL('itms-apps://apps.apple.com/app/id1'))
  assert.ok(safeDownloadURL('market://details?id=x'))
  assert.ok(!safeDownloadURL('http://example.com/app.apk'))
  assert.ok(!safeDownloadURL('javascript:alert(1)'))
  assert.ok(!safeDownloadURL(''))
})

test('nothing newer, nothing to ask', () => {
  assert.deepEqual(upgradePrompt('1.2.0', null), { kind: 'none' })
  assert.deepEqual(upgradePrompt('1.2.0', release('1.2.0', true)), { kind: 'none' })
  assert.deepEqual(upgradePrompt('1.2.0', release('1.1.9', true)), { kind: 'none' })
})

test('a newer release is offered, required if marked so', () => {
  assert.deepEqual(upgradePrompt('1.0.0', release('1.1.0')), { kind: 'optional', version: '1.1.0', url: store, text: 'notes' })
  assert.equal(upgradePrompt('1.0.0', release('1.1.0', true)).kind, 'forced')
})

test('a required release in between makes the newest one required', () => {
  assert.equal(upgradePrompt('1.0.0', release('1.2.0'), [release('1.1.0', true)]).kind, 'forced')
  // Already past the required one.
  assert.equal(upgradePrompt('1.1.0', release('1.2.0'), [release('1.1.0', true)]).kind, 'optional')
})

test('a put-off optional release is not offered again, a newer or required one is', () => {
  assert.equal(upgradePrompt('1.0.0', release('1.1.0'), [], '1.1.0').kind, 'none')
  assert.equal(upgradePrompt('1.0.0', release('1.2.0'), [], '1.1.0').kind, 'optional')
  assert.equal(upgradePrompt('1.0.0', release('1.1.0', true), [], '1.1.0').kind, 'forced')
})

test('unusable entries are ignored', () => {
  assert.equal(upgradePrompt('1.0.0', release('1.1.0', true, { hot: true })).kind, 'none')
  assert.equal(upgradePrompt('1.0.0', release('1.1.0', true, { url: 'http://x/app.apk' })).kind, 'none')
  assert.equal(upgradePrompt('1.0.0', release('next', true)).kind, 'none')
  assert.equal(upgradePrompt('1.0.0', release('1.1.0'), [release('1.0.5', true, { hot: true })]).kind, 'optional')
})
