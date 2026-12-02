import { Platform } from 'react-native'
import { requireOptionalNativeModule } from 'expo'

type StartupClock = { read(): unknown }

// Look up the module only when opt-in diagnostics actually request a sample.
// Older binaries and iOS legitimately have no Android clock module.
export function readStartupClock (): unknown {
  if (Platform.OS !== 'android')
    return null
  return requireOptionalNativeModule<StartupClock>('XimStartupClock')?.read() ?? null
}
