const { readdirSync } = require('node:fs')
const { join } = require('node:path')
const { spawnSync } = require('node:child_process')
function tests(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const file = join(dir, entry.name)
    return entry.isDirectory() ? tests(file) : entry.name.endsWith('.test.mjs') ? [file] : []
  })
}
const files = [
  ...tests('features/im'),
  'components/chat-list/store.ssr.test.mjs',
  'scripts/web-release.test.mjs',
  'desktop-updates/updater.test.cjs',
  'desktop-updates/release.test.mjs',
  'scripts/e2ee-asset-lock.test.cjs',
  'scripts/openim-wasm.test.cjs',
  'scripts/openim-native.test.cjs',
  'scripts/back-keeps-app-alive.test.cjs',
  'scripts/system-bars-follow-night-mode.test.cjs',
  'scripts/ios-push-notifications-plugin.test.cjs',
  'scripts/ios-callkit-plugin.test.cjs',
  'scripts/e2ee-performance.test.cjs',
  'scripts/e2ee-performance-observation.test.cjs',
  'scripts/e2ee-performance-cold-list.test.cjs',
  'scripts/e2ee-performance-runner.test.cjs',
  'scripts/e2ee-android-runner.test.cjs',
  'scripts/e2ee-android-startup-capture.test.cjs',
  'scripts/e2ee-android-startup-process.test.cjs',
  'scripts/e2ee-android-startup-runner.test.cjs',
  'scripts/e2ee-android-startup-ui.test.cjs',
]
const result = spawnSync(process.execPath, ['--test', '--test-concurrency=1', ...files], { stdio: 'inherit' })
process.exit(result.status ?? 1)
