import assert from 'node:assert/strict'
import test from 'node:test'
import { createWebComposerDrafts } from './composer-drafts.ts'

test('drafts and mention arrays remain isolated to one account owner', () => {
  const drafts = createWebComposerDrafts('alice', () => true)
  const mentions = ['bob']
  drafts.write('alice', 'sg_team', 'private')
  drafts.writeMentions('alice', 'sg_team', mentions)
  mentions.push('mallory')
  const read = drafts.mentions('alice', 'sg_team')
  read.push('mallory')
  assert.deepEqual(drafts.mentions('alice', 'sg_team'), ['bob'])
  assert.equal(drafts.read('alice', 'sg_team'), 'private')
  assert.throws(() => drafts.read('bob', 'sg_team'), /account changed/)
  const other = createWebComposerDrafts('alice', () => true)
  assert.equal(other.read('alice', 'sg_team'), '')
  drafts.clear('alice', 'sg_team')
  assert.deepEqual(drafts.mentions('alice', 'sg_team'), [])
})
test('dispose or lost account prevents read and write; limits retain existing drafts', () => {
  let current = true
  const drafts = createWebComposerDrafts('alice', () => current)
  drafts.write('alice', 'sg_team', 'saved')
  assert.throws(() => drafts.write('alice', 'sg_team', 'x'.repeat(65537)), /too large/)
  assert.equal(drafts.read('alice', 'sg_team'), 'saved')
  current = false
  assert.throws(() => drafts.read('alice', 'sg_team'), /account changed/)
  current = true
  drafts.dispose()
  assert.throws(() => drafts.read('alice', 'sg_team'), /account changed/)
})
