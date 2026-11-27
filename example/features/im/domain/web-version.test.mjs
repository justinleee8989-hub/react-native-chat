import assert from 'node:assert/strict'
import test from 'node:test'
import { parseDesktopState, parseWebVersion, servedNewerBuild } from './web-version.ts'

test('a served build other than the running one asks for a reload', () => {
  assert.equal(servedNewerBuild('20261127-a1', { build: '20261127-b2' }), true)
  assert.equal(servedNewerBuild('20261127-a1', { build: '20261127-a1' }), false)
  assert.equal(servedNewerBuild('20261127-a1', null), false)
  // Development builds have none and never ask.
  assert.equal(servedNewerBuild('', { build: 'x' }), false)
})

test('version.json is read strictly', () => {
  assert.deepEqual(parseWebVersion({ build: 'b1', version: '1.0.0' }), { build: 'b1', version: '1.0.0' })
  assert.equal(parseWebVersion({ build: '<script>' }), null)
  assert.equal(parseWebVersion({ build: 3 }), null)
  assert.equal(parseWebVersion('b1'), null)
  assert.equal(parseWebVersion(null), null)
})

test('desktop updater states are read strictly', () => {
  assert.deepEqual(parseDesktopState({ status: 'downloaded', version: '1.0.1' }), { status: 'downloaded', version: '1.0.1' })
  assert.deepEqual(parseDesktopState({ status: 'unsupported' }), { status: 'unsupported' })
  assert.equal(parseDesktopState({ status: 'installed' }), null)
  assert.equal(parseDesktopState(undefined), null)
})
