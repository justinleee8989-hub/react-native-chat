import assert from 'node:assert/strict'
import test from 'node:test'
import { observeStartupClock } from './startup-clock-observation.ts'
import { createStartupObservation } from './startup-observation.ts'

const event = { schema: 1, clock: 'js-monotonic', phase: 'chat-press', atMs: 17.5 }
const valid = { processID: 43, processStartedAtMs: 1000, sampledAtMs: 1900, debuggable: false }
const unavailable = { schema: 1, phase: 'chat-press', jsAtMs: 17.5, status: 'unavailable' }

test('keeps native observation and JS milestone in separate domains, dropping extra bridge data', () => {
  assert.deepEqual(observeStartupClock(event, () => ({ ...valid, token: 'private', elapsedMs: 0 })), {
    schema: 1, phase: 'chat-press', jsAtMs: 17.5, status: 'observed',
    clock: 'android-elapsed-realtime', ...valid,
  })
})

test('preserves the debuggable marker instead of labelling every native sample release', () => {
  assert.equal(observeStartupClock(event, () => ({ ...valid, debuggable: true })).debuggable, true)
})

for (const [label, value] of [
  ['missing bridge', null],
  ['invalid result', '1000'],
  ['missing fields', {}],
  ['invalid pid', { ...valid, processID: 0 }],
  ['fractional pid', { ...valid, processID: 1.2 }],
  ['negative process start', { ...valid, processStartedAtMs: -1 }],
  ['nonfinite sample', { ...valid, sampledAtMs: Infinity }],
  ['unsafe sample', { ...valid, sampledAtMs: Number.MAX_SAFE_INTEGER + 1 }],
  ['fractional sample', { ...valid, sampledAtMs: 1900.5 }],
  ['time before start', { ...valid, sampledAtMs: 999 }],
  ['missing build marker', { ...valid, debuggable: undefined }],
]) {
  test(`${label} supplies no invented native timestamp`, () => {
    assert.deepEqual(observeStartupClock(event, () => value), unavailable)
  })
}

test('bridge failures do not interrupt the application observer or log exception contents', () => {
  const lines = []
  const observer = createStartupObservation(true, () => 10, milestone => {
    lines.push(observeStartupClock(milestone, () => { throw new Error('private bridge failure') }))
  })
  observer.homeLayout('private-account', true)
  observer.coverHidden('private-account')
  assert.deepEqual(lines.map(line => line.phase), ['home-data-layout', 'startup-cover-hidden-commit'])
  assert.ok(lines.every(line => line.status === 'unavailable'))
  assert.equal(JSON.stringify(lines).includes('private'), false)
})

test('disabled diagnostics do not read the optional native clock', () => {
  const observer = createStartupObservation(false, () => assert.fail('JS clock'), milestone => {
    observeStartupClock(milestone, () => assert.fail('native clock'))
  })
  observer.homeLayout('account', true)
  observer.coverHidden('account')
  observer.press('account', 'conversation', true)
})
