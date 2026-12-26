import { Platform } from 'react-native'
import { requireOptionalNativeModule } from 'expo-modules-core'

/** The secure-window switch of the app's protected media module (`XimProtectedMedia`). */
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
