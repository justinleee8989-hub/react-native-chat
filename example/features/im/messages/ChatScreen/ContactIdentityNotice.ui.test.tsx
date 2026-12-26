import React from 'react'
import { afterEach, beforeEach, expect, it, jest } from '@jest/globals'
import { act, render } from '@testing-library/react-native'
import { clearContactSecurity, publishContactSecurity } from '../../e2ee/contact-security'
import { checkContactIdentity } from '../../infrastructure/e2ee/contact-safety'
import ContactIdentityNotice from './ContactIdentityNotice'

const scope = { baseURL: 'https://chat.test', session: { userID: 'alice' } }
jest.mock('../../infrastructure/e2ee/contact-safety', () => ({ checkContactIdentity: jest.fn() }))
jest.mock('../../application/store', () => {
  // One state, as the store gives the same session until it changes.
  const state = { session: { userID: 'alice' }, config: { chat: 'https://chat.test' }, conversations: [{ conversationID: 'si_peer_alice', userID: 'peer' }, { conversationID: 'sg_group', groupID: 'group' }] }
  return { useOpenIM: () => state }
})
jest.mock('../../ui/preferences', () => ({ useLanguageChoice: () => 'en', useProductLayout: () => ({ desktop: false }), useProductScheme: () => 'dark' }))
jest.mock('../../ui/theme', () => ({ useProductTheme: () => ({ danger: '#ff0000', text2: '#888888' }) }))
jest.mock('expo-router', () => ({ Link: ({ children }: React.PropsWithChildren) => children }))
beforeEach(() => {
  jest.mocked(checkContactIdentity).mockClear()
})
afterEach(() => clearContactSecurity(scope))
it('uses a neutral notice for an unverified contact and a red alert for a previously verified contact', async () => {
  publishContactSecurity(scope, 'peer', true, false)
  const view = await render(<ContactIdentityNotice conversationID='si_peer_alice' />)
  const text = view.getByText(/safety code/i)
  expect(text).toHaveStyle({ color: '#888888' })
  expect(view.queryByRole('alert')).toBeNull()
  await act(() => publishContactSecurity(scope, 'peer', true, true))
  expect(view.getByRole('alert')).toHaveStyle({ color: '#ff0000' })
  await act(() => publishContactSecurity(scope, 'peer', false))
  expect(view.queryByRole('alert')).toBeNull()
})
it('never displays a contact warning on an unrelated conversation or a group', async () => {
  publishContactSecurity(scope, 'peer', true, true)
  const view = await render(<ContactIdentityNotice conversationID='sg_group' />)
  expect(view.toJSON()).toBeNull()
  await view.rerender(<ContactIdentityNotice conversationID='si_other_alice' />)
  expect(view.toJSON()).toBeNull()
})
it('asks for the contact\'s key to be compared when their chat opens, and not for a group', async () => {
  const check = jest.mocked(checkContactIdentity)
  const view = await render(<ContactIdentityNotice conversationID='si_peer_alice' />)
  expect(check).toHaveBeenCalledTimes(1)
  expect(check).toHaveBeenLastCalledWith(expect.objectContaining({ baseURL: 'https://chat.test', session: { userID: 'alice' } }), 'peer')
  await view.rerender(<ContactIdentityNotice conversationID='sg_group' />)
  expect(check).toHaveBeenCalledTimes(1)
})
