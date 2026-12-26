import AsyncStorage from '@react-native-async-storage/async-storage'
import { movingSealedStorage } from './moving-sealed-storage'
import { draftSealedStorage } from './sealed-storage'

// Separate from session storage: signing out retains recoverable account drafts. Sealed under a
// keychain key (FRONTEND_SECURITY_REVIEW_2026-12-24.md 中-4); a draft an older build left in plain
// storage moves over when read.
export const draftStorage = movingSealedStorage(draftSealedStorage, AsyncStorage)
