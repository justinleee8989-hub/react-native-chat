// The runtime version (app.json "runtimeVersion": fingerprint) decides which installed builds a
// 热更新 reaches: only builds with the same fingerprint get it. Expo's default ("balanced"), with
// these changes:
// - package.json scripts are left out: they are release and dev tooling (app-update,
//   web-release, start…) and do not change the native app, yet adding one would otherwise cut
//   every installed build off from later updates.
// - So is the text of .gitignore, for the same reason. Whether ios/ and android/ are generated
//   (and so left to the config) is still read from it; what it ignores is not hashed.
// - The app version (version, ios.buildNumber, android.versionCode) stays in. An update carries
//   app.json in its manifest and the upgrade prompt reads the version from there, so an update
//   made after a version bump must not reach builds of the old version.
// Native dependencies, config plugins, the rest of app.json and the ios/android sources count.
const { SourceSkips } = require('@expo/fingerprint')

/** @type {import('@expo/fingerprint').Config} */
module.exports = {
  sourceSkips:
    SourceSkips.PackageJsonAndroidAndIosScriptsIfNotContainRun
    | SourceSkips.ExpoConfigRuntimeVersionIfString
    | SourceSkips.EasJson
    | SourceSkips.Easignore
    | SourceSkips.AutolinkingConfigPaths
    | SourceSkips.PackageJsonScriptsAll
    | SourceSkips.GitIgnore,
}
