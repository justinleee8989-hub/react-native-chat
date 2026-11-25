import { Platform } from 'react-native'
import { requireOptionalNativeModule } from 'expo'

export type BiometricKind = 'face' | 'fingerprint'
type LocalAuthentication = typeof import('expo-local-authentication')

// Loaded only when the app was built with it: a build from before the passcode lock has no native
// side, and importing the package there throws on load. Such a build offers no biometrics.
let module: LocalAuthentication | null | undefined
function localAuthentication () {
  if (module === undefined)
    module = Platform.OS !== 'web' && requireOptionalNativeModule('ExpoLocalAuthentication')
      ? require('expo-local-authentication') as LocalAuthentication
      : null
  return module
}

/** What this device can unlock with, when the user has set it up; null otherwise (and on web). */
export async function biometricKind (): Promise<BiometricKind | null> {
  const auth = localAuthentication()
  if (!auth)
    return null
  try {
    if (!(await auth.hasHardwareAsync()) || !(await auth.isEnrolledAsync()))
      return null
    const types = await auth.supportedAuthenticationTypesAsync()
    if (types.includes(auth.AuthenticationType.FACIAL_RECOGNITION))
      return 'face'
    return types.includes(auth.AuthenticationType.FINGERPRINT) ? 'fingerprint' : null
  } catch {
    return null
  }
}

/** Asks the system to recognise the owner; the passcode stays the fallback, so the system's is off. */
export async function confirmOwner (promptMessage: string, cancelLabel: string) {
  const auth = localAuthentication()
  if (!auth)
    return false
  try {
    const result = await auth.authenticateAsync({ promptMessage, cancelLabel, disableDeviceFallback: true })
    return result.success
  } catch {
    return false
  }
}
