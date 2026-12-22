import { useLayoutEffect, useState } from 'react'
import { Platform, StatusBar } from 'react-native'

/**
 * Light status bar content over a dark page shown in a modal (the call page, the ringing call, the
 * image viewer), back to the app's own once it closes. Android's modal window copies the status
 * bar's look when it opens, so the page is held back until the change has reached the screen:
 * opened first, the clock and icons stayed dark on the dark call background, almost invisible. The
 * web has no status bar (react-native-web has no stack entries), so there it does nothing.
 */
export function useLightStatusBar () {
  const [ready, setReady] = useState(Platform.OS !== 'android')
  useLayoutEffect(() => {
    if (Platform.OS === 'web')
      return
    const entry = StatusBar.pushStackEntry({ barStyle: 'light-content', animated: false })
    let frame = Platform.OS === 'android' ? requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => setReady(true))
    }) : 0
    return () => {
      cancelAnimationFrame(frame)
      StatusBar.popStackEntry(entry)
    }
  }, [])
  return ready
}
