import { draftSealedStorage } from './sealed-storage'

// Separate from session storage: signing out retains recoverable account drafts. Sealed under a
// keychain key on the phones and this browser's key on the web (FRONTEND_SECURITY_REVIEW_2026-12-24.md 中-4).
export const draftStorage = draftSealedStorage
