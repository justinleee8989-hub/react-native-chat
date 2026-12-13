const assert = require('node:assert/strict')
const { test } = require('node:test')
const { followNightMode } = require('../plugins/withSystemBarsFollowNightMode.cjs')

const mainActivity = `package com.anonymous.example

class MainActivity : ReactActivity() {
  override fun getMainComponentName(): String = "main"
}
`

test('the system bars follow the app\'s night mode: the method goes in once, before getMainComponentName', () => {
  const out = followNightMode(mainActivity)
  assert.match(out, /override fun onConfigurationChanged\(newConfig: android\.content\.res\.Configuration\) \{\n {4}super\.onConfigurationChanged\(newConfig\)/)
  assert.ok(out.indexOf('onConfigurationChanged') < out.indexOf('getMainComponentName'))
  assert.equal(followNightMode(out), out)
})

test('a MainActivity without getMainComponentName stops the build instead of shipping without the fix', () => {
  assert.throws(() => followNightMode('class MainActivity : ReactActivity() {\n}\n'), /no getMainComponentName/)
})
