// The app's own 外观 (浅色/深色) switches Android's night mode at run time (Appearance.setColorScheme).
// MainActivity handles uiMode itself, so nothing redraws the status and navigation bars for the new
// mode: a dark app kept dark clock and icons and a light navigation bar until it was restarted.
// Re-applied here on every configuration change, from the activity's new night mode.
const { withMainActivity } = require('expo/config-plugins')

const marker = '// xim: system bars follow night mode'
const method = `
  ${marker}
  override fun onConfigurationChanged(newConfig: android.content.res.Configuration) {
    super.onConfigurationChanged(newConfig)
    // The app's own choice (AppCompat's night mode) wins; the configuration passed in is the phone's.
    val dark = when (androidx.appcompat.app.AppCompatDelegate.getDefaultNightMode()) {
      androidx.appcompat.app.AppCompatDelegate.MODE_NIGHT_YES -> true
      androidx.appcompat.app.AppCompatDelegate.MODE_NIGHT_NO -> false
      else -> (newConfig.uiMode and android.content.res.Configuration.UI_MODE_NIGHT_MASK) ==
        android.content.res.Configuration.UI_MODE_NIGHT_YES
    }
    androidx.core.view.WindowCompat.getInsetsController(window, window.decorView).run {
      isAppearanceLightStatusBars = !dark
      isAppearanceLightNavigationBars = !dark
    }
  }
`

/** MainActivity with `method` added before `getMainComponentName`, once. */
function followNightMode (contents) {
  if (contents.includes(marker))
    return contents
  const anchor = /\n  override fun getMainComponentName\(\)/
  if (!anchor.test(contents))
    throw new Error('withSystemBarsFollowNightMode: MainActivity has no getMainComponentName to add the method before')
  return contents.replace(anchor, `${method}\n  override fun getMainComponentName()`)
}

module.exports = function withSystemBarsFollowNightMode (config) {
  return withMainActivity(config, next => {
    if (next.modResults.language === 'kt')
      next.modResults.contents = followNightMode(next.modResults.contents)
    return next
  })
}
module.exports.followNightMode = followNightMode
