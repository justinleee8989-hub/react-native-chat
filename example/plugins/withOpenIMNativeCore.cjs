const { withProjectBuildGradle } = require('expo/config-plugins')

// io.openim:core-sdk 3.8.3-xim.1 is XIM's own OpenIM core build, kept as a local Maven repository
// in vendor/openim-native (see scripts/openim-native.cjs). Every module resolves it, the app too.
const repository = 'maven { url("$rootDir/../vendor/openim-native/android") } // XIM OpenIM core'

module.exports = config => withProjectBuildGradle(config, mod => {
  if (!mod.modResults.contents.includes(repository)) {
    const anchor = /allprojects\s*\{\s*repositories\s*\{/
    if (!anchor.test(mod.modResults.contents)) throw new Error('android/build.gradle has no allprojects repositories block')
    mod.modResults.contents = mod.modResults.contents.replace(anchor, match => `${match}\n    ${repository}`)
  }
  return mod
})
