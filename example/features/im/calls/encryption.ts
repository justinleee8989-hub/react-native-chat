import { createNativeCallEncryption } from '../infrastructure/e2ee/call.native'
import type { CallEncryption } from './encryption-types'

export function createCallEncryption (): CallEncryption {
  return createNativeCallEncryption()
}
