import { Platform } from 'react-native'
import { requireOptionalNativeModule } from 'expo'

/**
 * The secure-window switch of the app's protected media module (`XimProtectedMedia`). FLAG_SECURE
 * needs only the current activity's window, and that module is the app's own native module already
 * in every build: a module of its own would be one more to register and keep for one call.
 */
type SecureScreenModule = { setSecureScreen: (enabled: boolean) => Promise<boolean> }

/**
 * Marks the app's window secure (Android: no screenshots or recording, blank in recent apps) or
 * clears it. Does nothing on the web or in a build without the native module; never throws.
 */
export async function setSecureScreen (on: boolean) {
  if (Platform.OS === 'web')
    return
  await requireOptionalNativeModule<SecureScreenModule>('XimProtectedMedia')?.setSecureScreen(on).catch(() => {})
}
