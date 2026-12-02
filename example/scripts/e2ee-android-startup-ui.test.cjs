const assert = require('node:assert/strict')
const { test } = require('node:test')
const { parseStartupHierarchy, startupTapPoint } = require('./e2ee-android-startup-hierarchy.cjs')
const { openFirstAndroidChat } = require('./e2ee-android-startup-ui.cjs')

const packageName = 'com.fixture.xim'
const node = (id, box, children = '', extras = '') => `<node resource-id="${id}" package="${packageName}" enabled="true" clickable="true" bounds="${box}" text="private &amp; text" ${extras}>${children}</node>`
const row = node('xim-startup-first-chat', '[0,20][100,60]')
const list = node('xim-startup-list', '[0,0][100,200]', row)
const chat = node('xim-startup-chat', '[0,0][100,200]')
const xml = contents => `<?xml version="1.0"?><hierarchy rotation="0">${contents}</hierarchy>\nUI hierchary dumped to: /dev/tty`

test('locates the actual row inside its list without returning private accessibility text', () => {
  const parsed = parseStartupHierarchy(xml(list), packageName)
  assert.deepEqual(startupTapPoint(parsed), { x: 50, y: 40 })
  assert.equal(JSON.stringify(parsed).includes('private'), false)
  assert.equal(JSON.stringify(parsed).includes(packageName), false)
})

for (const [name, input] of [
  ['foreign package', xml(list).replaceAll(packageName, 'com.other.app')],
  ['duplicate row', xml(node('xim-startup-list', '[0,0][100,200]', row + row))],
  ['disabled target', xml(list).replace('enabled="true"', 'enabled="false"')],
  ['empty bounds', xml(list).replace('[0,20][100,60]', '[0,20][0,60]')],
  ['invalid nesting', xml(list).replace('</node>', '</hierarchy>')],
  ['entity declaration', '<!DOCTYPE hierarchy [<!ENTITY attack "bad">]>' + xml(list)],
  ['duplicate attribute', xml(list).replace('package=', 'enabled="true" package=')],
]) {
  test(`rejects ${name} instead of selecting a tap target`, () => {
    assert.throws(() => parseStartupHierarchy(input, packageName))
  })
}

test('does not tap a chat page, a missing list, or a row outside its list', () => {
  assert.equal(startupTapPoint(parseStartupHierarchy(xml(chat), packageName)), undefined)
  assert.equal(startupTapPoint(parseStartupHierarchy(xml(row), packageName)), undefined)
  assert.throws(() => startupTapPoint(parseStartupHierarchy(xml(node('xim-startup-list', '[0,100][100,200]', row)), packageName)))
})

test('handles attribute quotes and angle brackets without treating text as elements', () => {
  const input = xml(list).replace('text="private &amp; text"', 'text="private > text"')
  assert.deepEqual(startupTapPoint(parseStartupHierarchy(input, packageName)), { x: 50, y: 40 })
})

function fixture (frames, changes = {}) {
  const commands = []
  const options = { adb: '/fixture/adb', serial: 'fixture-device', packageName, attempts: 2, signal: changes.signal }
  let index = 0
  const run = async args => {
    commands.push(args)
    if (args[1] === "'input'") return { code: changes.tapFailure ? null : 0, stdout: '' }
    assert.equal(args[1], "'uiautomator'")
    const frame = frames[Math.min(index++, frames.length - 1)]
    changes.onInspect?.()
    return { code: 0, stdout: frame }
  }
  return { commands, options, dependencies: { run, pause: async () => {} } }
}

test('performs exactly one tap and requires a subsequent actual chat hierarchy', async () => {
  const f = fixture([xml(list), xml(chat)])
  const result = await openFirstAndroidChat(f.options, f.dependencies)
  assert.deepEqual(result, { state: 'chat-opened', source: 'android-accessibility-interaction', taps: 1, performanceSample: false })
  assert.equal(f.commands.length, 3)
  assert.deepEqual(f.commands[1], ['shell', "'input'", "'tap'", "'50'", "'40'"])
})

test('a pre-existing chat is rejected before any tap', async () => {
  const f = fixture([xml(chat)])
  await assert.rejects(openFirstAndroidChat(f.options, f.dependencies), /began on a chat/)
  assert.equal(f.commands.length, 1)
})

test('an uncertain tap receipt is not retried', async () => {
  const f = fixture([xml(list)], { tapFailure: true })
  await assert.rejects(openFirstAndroidChat(f.options, f.dependencies), /command failed/)
  assert.equal(f.commands.filter(args => args[1] === "'input'").length, 1)
})

test('missing navigation after a tap remains a failed interaction', async () => {
  const f = fixture([xml(list)])
  await assert.rejects(openFirstAndroidChat(f.options, f.dependencies), /did not open/)
  assert.equal(f.commands.filter(args => args[1] === "'input'").length, 1)
})

test('missing selectors never cause a coordinate guess', async () => {
  const f = fixture([xml('')])
  await assert.rejects(openFirstAndroidChat(f.options, f.dependencies), /did not become actionable/)
  assert.equal(f.commands.filter(args => args[1] === "'input'").length, 0)
})

test('an abort while reading the hierarchy prevents the later tap', async () => {
  const controller = new AbortController()
  const f = fixture([xml(list)], { signal: controller.signal, onInspect: () => controller.abort() })
  await assert.rejects(openFirstAndroidChat(f.options, f.dependencies), /cancelled/)
  assert.equal(f.commands.length, 1)
})
