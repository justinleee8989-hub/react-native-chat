const assert = require('node:assert/strict')
const test = require('node:test')
const { quarantine, quarantineValue } = require('./quarantine.cjs')

test('the quarantine mark has the browser format and a failure is only logged', async () => {
  assert.equal(quarantineValue(0x676d1234 * 1000, 'abcdef01-2345-6789-abcd-ef0123456789'), '0081;676d1234;XIM;ABCDEF01-2345-6789-ABCD-EF0123456789')
  const calls = []
  const warnings = []
  const log = { warn: (...args) => warnings.push(args) }
  assert.equal(await quarantine('/x/a.pdf', { platform: 'darwin', run: (command, args, options, done) => { calls.push([command, args]); done(null) }, log }), true)
  assert.equal(calls[0][0], '/usr/bin/xattr')
  assert.deepEqual(calls[0][1].slice(0, 2), ['-w', 'com.apple.quarantine'])
  assert.equal(calls[0][1][3], '/x/a.pdf')
  assert.equal(await quarantine('/x/b.pdf', { platform: 'darwin', run: (command, args, options, done) => done(Object.assign(new Error('no'), { code: 'EACCES' })), log }), false)
  assert.equal(warnings.length, 1)
})

test('only macOS gets the mark; Windows and others run nothing', async () => {
  const calls = []
  const run = (...args) => { calls.push(args); args.at(-1)(null) }
  for (const platform of ['win32', 'linux'])
    assert.equal(await quarantine('/x/a.pdf', { platform, run }), false)
  assert.equal(calls.length, 0)
})
