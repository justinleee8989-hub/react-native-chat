import assert from 'node:assert/strict'
import test from 'node:test'
import { buildID } from './web-release.mjs'
import { cacheControl } from './web-serve.mjs'

test('build IDs are time and commit, and fit what pages accept', () => {
  const id = buildID(new Date('2026-11-27T08:09:10.123Z'), 'abc1234def')
  assert.equal(id, '20261127-080910-abc1234def')
  assert.match(id, /^[A-Za-z0-9._-]{1,64}$/)
  assert.equal(buildID(new Date('2026-11-27T08:09:10Z'), ''), '20261127-080910-local')
})

test('index.html and version.json are never cached, hashed bundles are', () => {
  assert.equal(cacheControl('/index.html'), 'no-cache')
  assert.equal(cacheControl('/version.json'), 'no-cache')
  assert.match(cacheControl('/_expo/static/js/web/entry-abc.js'), /immutable/)
})
