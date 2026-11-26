import { AppState, Platform } from 'react-native'
import { watchNativeForeground, watchWebForeground } from './foreground-events'

/** `onResume` is told how long the app was away, in ms. */
export function subscribeForeground (onResume: (away: number) => void) {
  if (Platform.OS === 'web' && typeof document !== 'undefined' && typeof window !== 'undefined')
    return watchWebForeground(document, window, onResume)
  return watchNativeForeground(AppState, onResume)
}
