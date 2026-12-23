const assert = require('node:assert/strict')
const { test } = require('node:test')
const withIosPushNotifications = require('../plugins/withIosPushNotifications.cjs')

test('the iOS build gets the push entitlement, and nothing is set up for Android', async () => {
  const config = withIosPushNotifications({ name: 'XIM', slug: 'xim', ios: {}, android: {} })
  assert.deepEqual(Object.keys(config.mods), ['ios'])
  const entitlements = await config.mods.ios.entitlements({ modResults: {}, modRequest: {}, modRaw: {} })
  assert.equal(entitlements.modResults['aps-environment'], 'development')
})
