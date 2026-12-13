const assert = require('node:assert/strict')
const { test } = require('node:test')
const { keepAppAlive } = require('../plugins/withBackKeepsAppAlive.cjs')

// The method as Expo's MainActivity template writes it (expo 58).
const expoMainActivity = `package com.anonymous.example

import android.os.Build
import android.os.Bundle

class MainActivity : ReactActivity() {
  override fun getMainComponentName(): String = "main"

  /**
    * Align the back button behavior with Android S
    * where moving root activities to background instead of finishing activities.
    * @see <a href="https://developer.android.com/reference/android/app/Activity#onBackPressed()">onBackPressed</a>
    */
  override fun invokeDefaultOnBackPressed() {
      if (Build.VERSION.SDK_INT <= Build.VERSION_CODES.R) {
          if (!moveTaskToBack(false)) {
              // For non-root activities, use the default implementation to finish them.
              super.invokeDefaultOnBackPressed()
          }
          return
      }

      // Use the default back button implementation on Android S
      // because it's doing more than [Activity.moveTaskToBack] in fact.
      super.invokeDefaultOnBackPressed()
  }
}
`

test('back on the chat list sends the app to the background on every Android version', () => {
  const out = keepAppAlive(expoMainActivity)
  const method = out.slice(out.indexOf('override fun invokeDefaultOnBackPressed'))
  assert.match(method, /if \(!moveTaskToBack\(false\)\)\s+super\.invokeDefaultOnBackPressed\(\)/)
  assert.doesNotMatch(out, /VERSION_CODES|Build\./)
  assert.doesNotMatch(out, /import android\.os\.Build\n/)
  assert.match(out, /import android\.os\.Bundle\n/)
  assert.equal(keepAppAlive(out), out)
})

test('the Build import stays while something else in MainActivity uses it', () => {
  const out = keepAppAlive(expoMainActivity.replace('  override fun getMainComponentName', '  val sdk = Build.VERSION.SDK_INT\n  override fun getMainComponentName'))
  assert.match(out, /import android\.os\.Build\n/)
})

test('a MainActivity without the method stops the build instead of shipping without the fix', () => {
  assert.throws(() => keepAppAlive('class MainActivity : ReactActivity() {\n}\n'), /no invokeDefaultOnBackPressed/)
})
