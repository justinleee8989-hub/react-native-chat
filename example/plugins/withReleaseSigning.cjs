// Release builds are signed with XIM's own key, never the template's debug.keystore.
//
// Expo's template signs release with android/app/debug.keystore, which is the same public file for
// every React Native app: anyone could build an APK with that signature, install it over XIM as an
// "update", and take over its data directory and Android Keystore keys (the E2EE keys among them).
// docs/openim/FRONTEND_SECURITY_REVIEW_2026-12-24.md, 高-1.
//
// The key comes from Gradle properties (-P) or the environment, never from the repository:
//   XIM_ANDROID_KEYSTORE           path of the PKCS12 keystore (on the release machine)
//   XIM_ANDROID_KEYSTORE_PASSWORD  its password
//   XIM_ANDROID_KEY_ALIAS          the key's alias
//   XIM_ANDROID_KEY_PASSWORD       the key's password (PKCS12: the same as the store's)
// A release package or bundle task fails when they are not all set; debug builds are unchanged.
const { withAppBuildGradle } = require('expo/config-plugins')

const marker = '// xim: release signing'
const names = ['XIM_ANDROID_KEYSTORE', 'XIM_ANDROID_KEYSTORE_PASSWORD', 'XIM_ANDROID_KEY_ALIAS', 'XIM_ANDROID_KEY_PASSWORD']

const settings = `${marker}
def ximSigningValue = { String name -> (findProperty(name) ?: System.getenv(name))?.toString()?.trim() ?: null }
def ximReleaseSigning = [
    store: ximSigningValue('XIM_ANDROID_KEYSTORE'),
    storePassword: ximSigningValue('XIM_ANDROID_KEYSTORE_PASSWORD'),
    alias: ximSigningValue('XIM_ANDROID_KEY_ALIAS'),
    keyPassword: ximSigningValue('XIM_ANDROID_KEY_PASSWORD'),
]
def ximReleaseSigningProblem = {
    def missing = ${JSON.stringify(names)}.findAll { name -> !ximSigningValue(name) }
    if (missing)
        return "set \${missing.join(', ')} (Gradle -P or environment)"
    def store = file(ximReleaseSigning.store)
    if (!store.isFile())
        return "XIM_ANDROID_KEYSTORE is not a file"
    if (store.name == 'debug.keystore')
        return "XIM_ANDROID_KEYSTORE is the template's public debug.keystore"
    return null
}
`

const releaseConfig = `        release {
            if (ximReleaseSigning.store) {
                storeFile file(ximReleaseSigning.store)
                storePassword ximReleaseSigning.storePassword
                keyAlias ximReleaseSigning.alias
                keyPassword ximReleaseSigning.keyPassword
            }
        }
`

const guard = `
${marker}: a release package or bundle is never made without XIM's key.
gradle.taskGraph.whenReady { graph ->
    def releasePackaging = graph.allTasks.any { task -> task.project == project && task.name ==~ /(package|sign)Release(Bundle)?/ }
    def problem = releasePackaging ? ximReleaseSigningProblem() : null
    if (problem)
        throw new GradleException("XIM release signing: \${problem}. See plugins/withReleaseSigning.cjs.")
}
`

const debugConfig = /(    signingConfigs \{\n        debug \{\n[\s\S]*?\n        \}\n)(    \})/
const releaseUsesDebug = /(        release \{\n(?:\s*\/\/[^\n]*\n)*\s*)signingConfig signingConfigs\.debug/

function signRelease (contents) {
  if (contents.includes(marker))
    return contents
  if (!debugConfig.test(contents) || !releaseUsesDebug.test(contents) || !/^android \{$/m.test(contents))
    throw new Error('withReleaseSigning: app/build.gradle does not have the template signing setup')
  return contents
    .replace(/^android \{$/m, `${settings}\nandroid {`)
    .replace(debugConfig, `$1${releaseConfig}$2`)
    .replace(releaseUsesDebug, '$1signingConfig signingConfigs.release')
    .concat(guard)
}

module.exports = function withReleaseSigning (config) {
  return withAppBuildGradle(config, next => {
    if (next.modResults.language !== 'groovy')
      throw new Error('withReleaseSigning: app/build.gradle is not Groovy')
    next.modResults.contents = signRelease(next.modResults.contents)
    return next
  })
}
module.exports.signRelease = signRelease
