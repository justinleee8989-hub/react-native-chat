import assert from 'node:assert/strict'
import test from 'node:test'
import { badgeCount } from './badge-count.ts'

test('a badge says a count up to 99, and 99+ past it', () => {
  assert.equal(badgeCount(1), '1')
  assert.equal(badgeCount(99), '99')
  assert.equal(badgeCount(100), '99+')
})
