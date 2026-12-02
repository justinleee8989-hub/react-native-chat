import assert from 'node:assert/strict'
import test from 'node:test'
import { createStartupObservation } from './startup-observation.ts'

const account = 'private-account:private-token'
const chat = 'private-conversation'
function fixture () {
  const lines = []
  const state = { now: 10 }
  const observer = createStartupObservation(true, () => state.now++, line => lines.push(line))
  const prepared = () => {
    observer.homeLayout(account, true)
    observer.coverHidden(account)
    observer.splashRequested()
  }
  return { observer, lines, state, prepared, phases: () => lines.map(line => line.phase) }
}

test('disabled observation never reads a clock or publishes diagnostics', () => {
  const observer = createStartupObservation(false, () => assert.fail('clock'), () => assert.fail('log'))
  observer.homeLayout(account, true)
  observer.coverHidden(account)
  observer.splashRequested()
  observer.press(account, chat, true)
  observer.chat(account, chat, 'chat-route-commit')
})

test('records only fixed JS milestones without identities or a passing performance result', () => {
  const f = fixture()
  f.prepared()
  f.observer.press(account, chat, true)
  f.observer.chat(account, chat, 'chat-route-commit')
  f.observer.chat(account, chat, 'chat-layout')
  f.observer.chat(account, chat, 'chat-transition-end')
  assert.deepEqual(f.phases(), ['home-data-layout', 'startup-cover-hidden-commit', 'native-splash-hide-requested', 'chat-press', 'chat-route-commit', 'chat-layout', 'chat-transition-end'])
  for (const line of f.lines) {
    assert.deepEqual(Object.keys(line).sort(), ['atMs', 'clock', 'phase', 'schema'])
    assert.equal(line.clock, 'js-monotonic')
  }
  const output = JSON.stringify(f.lines)
  for (const secret of [account, 'private-token', chat]) assert.equal(output.includes(secret), false)
})

test('removing the cover without healthy list data is not ready evidence', () => {
  const f = fixture()
  f.observer.coverHidden(account)
  f.observer.splashRequested()
  f.observer.homeLayout(account, false)
  f.observer.press(account, chat, true)
  f.observer.chat(account, chat, 'chat-route-commit')
  assert.deepEqual(f.phases(), ['startup-cover-hidden-commit', 'native-splash-hide-requested', 'press-before-ready'])
})

test('a layout behind the startup cover cannot mark a click ready', () => {
  const f = fixture()
  f.observer.homeLayout(account, true)
  f.observer.press(account, chat, true)
  assert.deepEqual(f.phases(), ['home-data-layout', 'press-before-ready'])
})

test('a changed account closes the original observation instead of joining two lifetimes', () => {
  const f = fixture()
  f.prepared()
  const count = f.lines.length
  f.observer.press('other-account:other-token', chat, true)
  f.observer.press(account, chat, true)
  assert.equal(f.lines.length, count)
})

test('preloaded and unrelated chat layouts do not stand in for a clicked route', () => {
  const f = fixture()
  f.prepared()
  f.observer.chat(account, chat, 'chat-layout')
  f.observer.press(account, chat, true)
  f.observer.chat(account, 'other-chat', 'chat-route-commit')
  f.observer.chat(account, chat, 'chat-route-commit')
  assert.deepEqual(f.phases().slice(3), ['chat-press', 'chat-route-commit'])
})

for (const time of [NaN, Infinity, -1]) {
  test(`invalid clock ${time} cannot publish timing`, () => {
    const lines = []
    const observer = createStartupObservation(true, () => time, line => lines.push(line))
    observer.homeLayout(account, true)
    observer.coverHidden(account)
    assert.deepEqual(lines, [])
  })
}

test('a backwards clock closes the trace instead of using wall-clock fallback', () => {
  const f = fixture()
  f.observer.homeLayout(account, true)
  f.state.now = 1
  f.observer.coverHidden(account)
  f.state.now = 20
  f.observer.press(account, chat, true)
  assert.deepEqual(f.phases(), ['home-data-layout'])
})

test('a broken log sink never changes product actions or repeatedly throws', () => {
  let calls = 0
  const observer = createStartupObservation(true, () => 1, () => { calls++; throw new Error('log unavailable') })
  assert.doesNotThrow(() => observer.homeLayout(account, true))
  assert.doesNotThrow(() => observer.coverHidden(account))
  assert.equal(calls, 1)
})

test('an unavailable monotonic clock never escapes into navigation', () => {
  const observer = createStartupObservation(true, () => { throw new Error('clock unavailable') }, () => assert.fail('log'))
  assert.doesNotThrow(() => observer.homeLayout(account, true))
  assert.doesNotThrow(() => observer.press(account, chat, true))
})

test('repeated layout and transition callbacks do not manufacture additional samples', () => {
  const f = fixture()
  f.prepared()
  f.observer.homeLayout(account, true)
  f.observer.press(account, chat, true)
  f.observer.chat(account, chat, 'chat-transition-end')
  f.observer.chat(account, chat, 'chat-transition-end')
  assert.equal(f.phases().filter(phase => phase === 'home-data-layout').length, 1)
  assert.equal(f.phases().filter(phase => phase === 'chat-transition-end').length, 1)
})

test('losing healthy list data invalidates the attempt even if a later layout recovers', () => {
  const f = fixture()
  f.prepared()
  f.observer.homeLayout(account, false)
  f.observer.homeLayout(account, true)
  f.observer.press(account, chat, true)
  assert.equal(f.phases().at(-1), 'home-data-invalidated')
  assert.equal(f.phases().includes('chat-press'), false)
})

for (const second of [chat, 'other-chat']) {
  test(`a second click at ${second} invalidates the single-click observation`, () => {
    const f = fixture()
    f.prepared()
    f.observer.press(account, chat, true)
    f.observer.press(account, second, true)
    f.observer.chat(account, second, 'chat-route-commit')
    assert.equal(f.phases().at(-1), 'press-superseded')
    assert.equal(f.phases().includes('chat-route-commit'), false)
  })
}
