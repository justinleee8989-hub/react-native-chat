// Android's back key on the chat list sends the app to the background, as Android 12 and later do for
// launcher activities, on every version. Expo's MainActivity left it to the system from Android 12
// on, and Android 14 (Xiaomi, MIUI) finished the activity instead: each reopen built a new activity
// and the whole app again, and the finished one was never freed. React Native's
// maintainVisibleContentPosition listener of a chat laid out off-screen, never attached to the
// window, stayed registered with Fabric and held it (heap dump, 2026-12-13).
const { withMainActivity } = require('expo/config-plugins')

const marker = '// xim: back keeps the app alive'
const method = `  ${marker}
  override fun invokeDefaultOnBackPressed() {
      // Not the task's root (another app's task, a deep link): the activity closes as before.
      if (!moveTaskToBack(false))
          super.invokeDefaultOnBackPressed()
  }
`
const template = /  override fun invokeDefaultOnBackPressed\(\) \{\n[\s\S]*?\n  \}\n/

function keepAppAlive (contents) {
  let kept = contents
  if (!kept.includes(marker)) {
    if (!template.test(kept))
      throw new Error('withBackKeepsAppAlive: MainActivity has no invokeDefaultOnBackPressed to replace')
    kept = kept.replace(template, method)
  }
  // The template's method was all that used Build: left, the import is a compiler warning.
  return /\bBuild\./.test(kept) ? kept : kept.replace(/^import android\.os\.Build\n/m, '')
}

module.exports = function withBackKeepsAppAlive (config) {
  return withMainActivity(config, next => {
    if (next.modResults.language === 'kt')
      next.modResults.contents = keepAppAlive(next.modResults.contents)
    return next
  })
}
module.exports.keepAppAlive = keepAppAlive
