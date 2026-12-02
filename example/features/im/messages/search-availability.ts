import { Platform } from 'react-native'

// Web and the desktop app keep messages in an encrypted browser store. A full
// text index would keep the words in plaintext on disk, so they offer no search.
// On a phone an end-to-end encrypted chat (every single and group chat, si_/sg_) is kept
// as ciphertext only, and its search could only ever answer 未找到: it is not offered there either.
export function messageSearchAvailable (conversationID: string, os: string = Platform.OS): boolean {
  return os !== 'web' && !/^(si_|sg_)/.test(conversationID)
}
