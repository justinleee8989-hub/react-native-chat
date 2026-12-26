const assert = require('node:assert/strict')
const { test } = require('node:test')
const { signRelease } = require('../plugins/withReleaseSigning.cjs')

// The parts of app/build.gradle as Expo's template writes them (Expo SDK 58, package.json).
const template = `apply plugin: "com.android.application"

android {
    ndkVersion rootProject.ext.ndkVersion
    signingConfigs {
        debug {
            storeFile file('debug.keystore')
            storePassword 'android'
            keyAlias 'androiddebugkey'
            keyPassword 'android'
        }
    }
    buildTypes {
        debug {
            signingConfig signingConfigs.debug
        }
        release {
            // Caution! In production, you need to generate your own keystore file.
            // see https://reactnative.dev/docs/signed-apk-android.
            signingConfig signingConfigs.debug
            minifyEnabled enableMinifyInReleaseBuilds
        }
    }
}
`

test('release is signed with the release config, debug keeps the debug keystore', () => {
  const signed = signRelease(template)
  assert.match(signed, /        release \{\n            \/\/ Caution![^\n]*\n[^\n]*\n            signingConfig signingConfigs\.release\n/)
  assert.match(signed, /        debug \{\n            signingConfig signingConfigs\.debug\n/)
  assert.equal(signed.match(/signingConfigs\.debug/g).length, 1)
  assert.match(signed, /    signingConfigs \{\n        debug \{[\s\S]*?\n        \}\n        release \{\n            if \(ximReleaseSigning\.store\)/)
})

test('the key comes only from properties or the environment, and release packaging is guarded', () => {
  const signed = signRelease(template)
  assert.ok(signed.indexOf('def ximReleaseSigning') < signed.indexOf('android {'))
  assert.match(signed, /findProperty\(name\) \?: System\.getenv\(name\)/)
  for (const name of ['XIM_ANDROID_KEYSTORE', 'XIM_ANDROID_KEYSTORE_PASSWORD', 'XIM_ANDROID_KEY_ALIAS', 'XIM_ANDROID_KEY_PASSWORD'])
    assert.ok(signed.includes(name), name)
  assert.match(signed, /gradle\.taskGraph\.whenReady/)
  assert.match(signed, /\(package\|sign\)Release\(Bundle\)\?/)
  assert.match(signed, /debug\.keystore/)
})

test('applying twice changes nothing', () => {
  const once = signRelease(template)
  assert.equal(signRelease(once), once)
})

test('a template it does not know is an error, not an unsigned or debug-signed release', () => {
  assert.throws(() => signRelease(template.replace('signingConfig signingConfigs.debug\n            minify', 'minify')), /template signing setup/)
  assert.throws(() => signRelease('android {\n}\n'), /template signing setup/)
})
