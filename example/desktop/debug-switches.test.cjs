const assert = require('node:assert/strict')
const { test } = require('node:test')
const { debuggingSwitchesOn, refuseDebugging } = require('./debug-switches.cjs')

const commandLine = switches => ({ hasSwitch: name => switches.includes(name) })
const app = switches => {
  const exits = []
  return { exits, commandLine: commandLine(switches), exit: code => exits.push(code) }
}

test('a release build quits when started with a remote debugging port or pipe', () => {
  for (const name of ['remote-debugging-port', 'remote-debugging-pipe', 'inspect', 'js-flags']) {
    const started = app([name])
    assert.equal(refuseDebugging(started, { defaultApp: undefined }), true, name)
    assert.deepEqual(started.exits, [1], name)
  }
})

test('an ordinary start, and development with `electron .`, carry on', () => {
  const ordinary = app(['lang'])
  assert.equal(refuseDebugging(ordinary, { defaultApp: undefined }), false)
  const development = app(['remote-debugging-port'])
  assert.equal(refuseDebugging(development, { defaultApp: true }), false)
  assert.deepEqual([...ordinary.exits, ...development.exits], [])
})

test('every switch found is reported', () => {
  assert.deepEqual(debuggingSwitchesOn(commandLine(['remote-debugging-port', 'js-flags', 'lang'])), ['remote-debugging-port', 'js-flags'])
})
