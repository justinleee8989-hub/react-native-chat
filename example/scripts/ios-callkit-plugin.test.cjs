const assert = require('node:assert/strict')
const { test } = require('node:test')
const withIosCallKit = require('../plugins/withIosCallKit.cjs')

test('incoming calls in the call banner add the voip background mode, keeping the others', async () => {
  const config = withIosCallKit({ name: 'XIM', slug: 'xim', ios: {} })
  const plist = await config.mods.ios.infoPlist({ modResults: { UIBackgroundModes: ['audio'] }, modRequest: {}, modRaw: {} })
  assert.deepEqual(plist.modResults.UIBackgroundModes, ['audio', 'voip'])
})
