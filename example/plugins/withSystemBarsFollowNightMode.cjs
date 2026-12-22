// The app's own 外观 (浅色/深色) switches Android's night mode at run time (Appearance.setColorScheme).
// MainActivity handles uiMode itself, so nothing redraws the status and navigation bars for the new
// mode: a dark app kept dark clock and icons and a light navigation bar until it was restarted.
// Re-applied here on every configuration change, from the activity's new night mode, and once the
// activity is created.
//
// The navigation bar has no contrast scrim (AppTheme's android:enforceNavigationBarContrast). With
// it, Android laid a light band over the navigation bar of every modal window (React Native's Modal
// is one): a light strip under the dark call page and the black image viewer (2026-12-22). Without
// it, React Native leaves the bar's icons to the window: the app's are set here, and a modal's are
// light, as over the dark pages that fill the screen.
const { withAndroidStyles, withMainActivity } = require('expo/config-plugins')

const marker = '// xim: system bars follow night mode'
const method = `
  ${marker}
  private fun followNightMode(config: android.content.res.Configuration) {
    // The app's own choice (AppCompat's night mode) wins; the configuration passed in is the phone's.
    val dark = when (androidx.appcompat.app.AppCompatDelegate.getDefaultNightMode()) {
      androidx.appcompat.app.AppCompatDelegate.MODE_NIGHT_YES -> true
      androidx.appcompat.app.AppCompatDelegate.MODE_NIGHT_NO -> false
      else -> (config.uiMode and android.content.res.Configuration.UI_MODE_NIGHT_MASK) ==
        android.content.res.Configuration.UI_MODE_NIGHT_YES
    }
    androidx.core.view.WindowCompat.getInsetsController(window, window.decorView).run {
      isAppearanceLightStatusBars = !dark
      isAppearanceLightNavigationBars = !dark
    }
  }

  override fun onPostCreate(savedInstanceState: android.os.Bundle?) {
    super.onPostCreate(savedInstanceState)
    followNightMode(resources.configuration)
  }

  override fun onConfigurationChanged(newConfig: android.content.res.Configuration) {
    super.onConfigurationChanged(newConfig)
    followNightMode(newConfig)
  }
`

/**
 * MainActivity with `method` before `getMainComponentName`. An earlier version of it (from a prebuild
 * without --clean over an older one) is replaced whole: kept, it left the activity without the
 * current one, saying nothing.
 */
function followNightMode (contents) {
  const anchor = '\n  override fun getMainComponentName()'
  const at = contents.indexOf(anchor)
  if (at < 0)
    throw new Error('withSystemBarsFollowNightMode: MainActivity has no getMainComponentName to add the method before')
  const earlier = contents.indexOf(`  ${marker}`)
  const before = earlier >= 0 && earlier < at ? contents.slice(0, earlier).replace(/\n$/, '') : contents.slice(0, at)
  return `${before}${method}${contents.slice(at)}`
}

const noScrim = { $: { name: 'android:enforceNavigationBarContrast', 'tools:targetApi': 'q' }, _: 'false' }

/** styles.xml with AppTheme's navigation bar contrast scrim off, once. */
function withoutNavigationBarScrim (styles) {
  const theme = styles.resources.style?.find(style => style.$.name === 'AppTheme')
  if (!theme)
    throw new Error('withSystemBarsFollowNightMode: styles.xml has no AppTheme to turn the navigation bar scrim off in')
  theme.item = (theme.item || []).filter(item => item.$.name !== noScrim.$.name)
  theme.item.push(noScrim)
  styles.resources.$ = { 'xmlns:tools': 'http://schemas.android.com/tools', ...styles.resources.$ }
  return styles
}

module.exports = function withSystemBarsFollowNightMode (config) {
  config = withMainActivity(config, next => {
    if (next.modResults.language === 'kt')
      next.modResults.contents = followNightMode(next.modResults.contents)
    return next
  })
  return withAndroidStyles(config, next => {
    next.modResults = withoutNavigationBarScrim(next.modResults)
    return next
  })
}
module.exports.followNightMode = followNightMode
module.exports.withoutNavigationBarScrim = withoutNavigationBarScrim
