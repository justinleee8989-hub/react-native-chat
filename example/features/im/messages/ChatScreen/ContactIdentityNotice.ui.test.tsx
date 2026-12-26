import React from 'react'
import { afterEach, beforeEach, expect, it, jest } from '@jest/globals'
import { act, render } from '@testing-library/react-native'
import { clearContactSecurity, publishContactSecurity } from '../../e2ee/contact-security'
import { loadContactSafety } from '../../infrastructure/e2ee/contact-safety'
import ContactIdentityNotice, { forgetContactChecks } from './ContactIdentityNotice'

const scope = { baseURL: 'https://chat.test', session: { userID: 'alice' } }
jest.mock('../../infrastructure/e2ee/contact-safety', () => ({ loadContactSafety: jest.fn(async () => ({})) }))
jest.mock('../../application/store', () => ({ captureOpenIMSession: () => () => true, useOpenIM: () => ({ session: { userID: 'alice' }, config: { chat: 'https://chat.test' }, conversations: [{ conversationID: 'si_peer_alice', userID: 'peer' }, { conversationID: 'sg_group', groupID: 'group' }] }) }))
jest.mock('../../ui/preferences', () => ({ useLanguageChoice: () => 'en', useProductLayout: () => ({ desktop: false }), useProductScheme: () => 'dark' }))
jest.mock('../../ui/theme', () => ({ useProductTheme: () => ({ danger: '#ff0000', text2: '#888888' }) }))
jest.mock('expo-router', () => ({ Link: ({ children }: React.PropsWithChildren) => children }))
beforeEach(() => {
  forgetContactChecks()
  jest.mocked(loadContactSafety).mockImplementation(async () => ({}) as never)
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
it('compares the contact\'s key when their chat opens, at most every 10 minutes', async () => {
  const load = jest.mocked(loadContactSafety)
  const first = await render(<ContactIdentityNotice conversationID='si_peer_alice' />)
  expect(load).toHaveBeenCalledTimes(1)
  expect(load).toHaveBeenLastCalledWith(expect.objectContaining({ baseURL: 'https://chat.test' }), 'peer')
  await first.unmount()
  await render(<ContactIdentityNotice conversationID='si_peer_alice' />)
  expect(load).toHaveBeenCalledTimes(1)
})
