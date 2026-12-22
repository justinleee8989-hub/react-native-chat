const assert = require('node:assert/strict')
const { test } = require('node:test')
const { followNightMode, withoutNavigationBarScrim } = require('../plugins/withSystemBarsFollowNightMode.cjs')

const mainActivity = `package com.anonymous.example

class MainActivity : ReactActivity() {
  override fun getMainComponentName(): String = "main"
}
`

test('the system bars follow the app\'s night mode: the method goes in once, before getMainComponentName', () => {
  const out = followNightMode(mainActivity)
  assert.match(out, /override fun onConfigurationChanged\(newConfig: android\.content\.res\.Configuration\) \{\n {4}super\.onConfigurationChanged\(newConfig\)\n {4}followNightMode\(newConfig\)/)
  // Also once the activity is up: without the scrim, React Native no longer sets the bar's icons.
  assert.match(out, /override fun onPostCreate\(savedInstanceState: android\.os\.Bundle\?\) \{\n {4}super\.onPostCreate\(savedInstanceState\)\n {4}followNightMode\(resources\.configuration\)/)
  assert.ok(out.indexOf('onConfigurationChanged') < out.indexOf('getMainComponentName'))
  assert.equal(followNightMode(out), out)
})

test('an earlier version of the method is replaced whole, not kept', () => {
  const earlier = mainActivity.replace('\n  override fun getMainComponentName()', `
  // xim: system bars follow night mode
  override fun onConfigurationChanged(newConfig: android.content.res.Configuration) {
    super.onConfigurationChanged(newConfig)
  }

  override fun getMainComponentName()`)
  assert.equal(followNightMode(earlier), followNightMode(mainActivity))
})

test('a MainActivity without getMainComponentName stops the build instead of shipping without the fix', () => {
  assert.throws(() => followNightMode('class MainActivity : ReactActivity() {\n}\n'), /no getMainComponentName/)
})

test('AppTheme has no navigation bar scrim: set once, whatever was there', () => {
  const styles = { resources: { style: [
    { $: { name: 'AppTheme', parent: 'Theme.AppCompat.DayNight.NoActionBar' }, item: [{ $: { name: 'android:enforceNavigationBarContrast' }, _: 'true' }, { $: { name: 'colorPrimary' }, _: '@color/colorPrimary' }] },
    { $: { name: 'Theme.App.SplashScreen' }, item: [] },
  ] } }
  const out = withoutNavigationBarScrim(withoutNavigationBarScrim(styles))
  const items = out.resources.style[0].item.filter(item => item.$.name === 'android:enforceNavigationBarContrast')
  assert.deepEqual(items.map(item => item._), ['false'])
  assert.equal(out.resources.$['xmlns:tools'], 'http://schemas.android.com/tools')
  assert.deepEqual(out.resources.style[1].item, [])
})

test('styles.xml without AppTheme stops the build instead of shipping with the scrim', () => {
  assert.throws(() => withoutNavigationBarScrim({ resources: { style: [] } }), /no AppTheme/)
})
