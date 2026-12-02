import { createWebCallEncryption } from '../infrastructure/e2ee/web/call'
import type { CallEncryption } from './encryption-types'

export function createCallEncryption (): CallEncryption {
  return createWebCallEncryption()
}
