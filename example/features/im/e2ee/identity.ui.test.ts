import { expect, it } from '@jest/globals'
import { validEncryptionConversation, validEncryptionID, validEncryptionIdentity } from './identity'

it('uses certificate Unicode limits for identities and conversations', () => {
  const user = '🚀'.repeat(128)
  const device = '🐱'.repeat(128)
  const conversationID = `sg_${'🚀'.repeat(125)}`
  expect(validEncryptionIdentity(`${user}:${device}`)).toBe(true)
  expect(validEncryptionConversation(conversationID)).toBe(true)
  expect(validEncryptionID(user + 'x')).toBe(false)
  expect(validEncryptionConversation(conversationID + 'x')).toBe(false)
})

it('rejects malformed UTF-16, whitespace edges and reserved delimiters', () => {
  for (const value of ['', 'x:y', 'x#y', ' x', 'x ', '\u0085x', 'x\u0085', '\ud800', '\udfff'])
    expect(validEncryptionID(value)).toBe(false)
  for (const value of ['user', 'user:device:extra', ':device', 'user:', 'user:#device'])
    expect(validEncryptionIdentity(value)).toBe(false)
})
