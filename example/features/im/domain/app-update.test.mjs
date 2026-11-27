import assert from 'node:assert/strict'
import test from 'node:test'
import { atColdStart, failAfterShortLaunches, isUrgentUpdate, parseLaunchMark, settled, updateRowStatus } from './app-update.ts'

test('a new update starts pending and settles into one success', () => {
  const start = atColdStart(null, 'u1')
  assert.deepEqual(start, { reports: [], mark: { updateID: 'u1', state: 'pending', launches: 1 } })
  const done = settled(start.mark)
  assert.deepEqual(done.report, { updateID: 'u1', status: 'success' })
  assert.deepEqual(settled(done.mark).report, null)
  assert.deepEqual(atColdStart(done.mark, 'u1'), { reports: [], mark: done.mark })
})

test('a pending update that is gone at the next cold start failed', () => {
  assert.deepEqual(atColdStart({ updateID: 'u2', state: 'pending' }, 'u1'), {
    reports: [{ updateID: 'u2', status: 'failure' }],
    mark: { updateID: 'u1', state: 'pending', launches: 1 },
  })
  // Rolled back to the build's own JavaScript.
  assert.deepEqual(atColdStart({ updateID: 'u2', state: 'pending' }, null), { reports: [{ updateID: 'u2', status: 'failure' }], mark: null })
})

test('one launch that ended early is still pending; two in a row are one failure', () => {
  assert.equal(failAfterShortLaunches, 2)
  const second = atColdStart({ updateID: 'u1', state: 'pending' }, 'u1')
  assert.deepEqual(second, { reports: [], mark: { updateID: 'u1', state: 'pending', launches: 2 } })
  // Crashes after its screen appeared: expo-updates runs it again at every cold start.
  const third = atColdStart(second.mark, 'u1')
  assert.deepEqual(third, { reports: [{ updateID: 'u1', status: 'failure' }], mark: { updateID: 'u1', state: 'failed' } })
  assert.deepEqual(atColdStart(third.mark, 'u1'), { reports: [], mark: third.mark }, 'reported once')
  assert.deepEqual(atColdStart(third.mark, 'u2').reports, [], 'nor again when it is replaced')
  // If it does stay up later, that counts too.
  assert.deepEqual(settled(third.mark), { report: { updateID: 'u1', status: 'success' }, mark: { updateID: 'u1', state: 'ok' } })
})

test('moving on from a settled update reports nothing about it', () => {
  assert.deepEqual(atColdStart({ updateID: 'u1', state: 'ok' }, 'u2').reports, [])
  assert.deepEqual(atColdStart({ updateID: 'u1', state: 'ok' }, null), { reports: [], mark: null })
})

test('launch marks are read defensively', () => {
  assert.equal(parseLaunchMark(null), null)
  assert.equal(parseLaunchMark('{'), null)
  assert.equal(parseLaunchMark('{"updateID":1,"state":"ok"}'), null)
  assert.deepEqual(parseLaunchMark('{"updateID":"u","state":"ok"}'), { updateID: 'u', state: 'ok' })
  assert.deepEqual(parseLaunchMark('{"updateID":"u","state":"failed"}'), { updateID: 'u', state: 'failed' })
  assert.deepEqual(parseLaunchMark('{"updateID":"u","state":"pending","launches":2}'), { updateID: 'u', state: 'pending', launches: 2 })
  assert.deepEqual(parseLaunchMark('{"updateID":"u","state":"pending","launches":-1}'), { updateID: 'u', state: 'pending' })
  assert.equal(parseLaunchMark('{"updateID":"u","state":"gone"}'), null)
})

test('only extra.urgent === true is urgent', () => {
  assert.equal(isUrgentUpdate({ extra: { urgent: true } }), true)
  assert.equal(isUrgentUpdate({ extra: { urgent: 'true' } }), false)
  assert.equal(isUrgentUpdate({}), false)
  assert.equal(isUrgentUpdate(undefined), false)
})

test('the update row: a ready update first, then work in progress, then what a check found', () => {
  const row = (over) => updateRowStatus({ ready: false, checking: false, downloading: false, manual: null, ...over })
  assert.equal(row({}), 'idle')
  assert.equal(row({ ready: true, downloading: true, manual: 'failed' }), 'ready')
  assert.equal(row({ downloading: true, checking: true }), 'downloading')
  assert.equal(row({ checking: true, manual: 'latest' }), 'checking', 'the launch check counts too')
  assert.equal(row({ manual: 'checking' }), 'checking')
  assert.equal(row({ manual: 'latest' }), 'latest')
  assert.equal(row({ manual: 'failed' }), 'failed')
})
