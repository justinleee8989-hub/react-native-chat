const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const { verifyOpenIMNative } = require('./openim-native.cjs')

test('iOS and Android ship the OpenIM core pinned by the lock', () => {
  const lock = verifyOpenIMNative()
  assert.match(lock.commit, /^[a-f0-9]{40}$/)
  const sdk = path.resolve(__dirname, '../node_modules/@openim/rn-client-sdk')
  assert.ok(fs.readFileSync(path.join(sdk, 'open-im-sdk-rn.podspec'), 'utf8').includes(`"OpenIMSDKCore","${lock.version}"`))
  assert.ok(fs.readFileSync(path.join(sdk, 'android/build.gradle'), 'utf8').includes(`io.openim:core-sdk:${lock.version}`))
  const plugins = require('../app.json').expo.plugins
  assert.ok(plugins.includes('./plugins/withOpenIMNativeCore.cjs'))
  const pods = plugins.find(plugin => Array.isArray(plugin) && plugin[0] === 'expo-build-properties')[1].ios.extraPods
  assert.deepEqual(pods, [{ name: 'OpenIMSDKCore', path: '../vendor/openim-native/ios' }])
})
