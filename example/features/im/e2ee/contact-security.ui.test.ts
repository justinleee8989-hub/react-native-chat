import { expect, it, jest } from '@jest/globals'
import { clearContactSecurity, contactSecurityKey, contactSecuritySnapshot, contactSecurityWarning, publishContactSecurity, subscribeContactSecurity } from './contact-security'

it('isolates authoritative contact warnings and only clears the selected account', () => {
  const alice = { session: { userID: 'alice' }, baseURL: 'https://chat.test' }
  const other = { session: { userID: 'other' }, baseURL: 'https://chat.test' }
  const key = contactSecurityKey(alice, 'peer')
  const notify = jest.fn()
  const stop = subscribeContactSecurity(key, notify)
  publishContactSecurity(alice, 'peer', true)
  publishContactSecurity(alice, 'peer', true)
  publishContactSecurity(other, 'peer', true)
  expect(contactSecuritySnapshot(key)).toBe(true)
  expect(notify).toHaveBeenCalledTimes(1)
  clearContactSecurity(alice)
  expect(contactSecuritySnapshot(key)).toBe(false)
  expect(contactSecuritySnapshot(contactSecurityKey(other, 'peer'))).toBe(true)
  expect(notify).toHaveBeenCalledTimes(2)
  stop()
  clearContactSecurity(other)
})

it('distinguishes a changed previously verified root without trusting the notice or approving it', () => {
  const scope = { session: { userID: 'alice' }, baseURL: 'https://chat.test' }
  const key = contactSecurityKey(scope, 'peer')
  const notify = jest.fn()
  const stop = subscribeContactSecurity(key, notify)
  publishContactSecurity(scope, 'peer', true, false)
  expect(contactSecurityWarning(key)).toBe('changed')
  publishContactSecurity(scope, 'peer', true, true)
  expect(contactSecurityWarning(key)).toBe('verifiedChanged')
  expect(notify).toHaveBeenCalledTimes(2)
  publishContactSecurity(scope, 'peer', true, true)
  expect(notify).toHaveBeenCalledTimes(2)
  publishContactSecurity(scope, 'peer', false, true)
  expect(contactSecurityWarning(key)).toBeUndefined()
  stop()
})
