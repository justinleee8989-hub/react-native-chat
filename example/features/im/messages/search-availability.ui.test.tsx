import React from 'react'
import { Platform } from 'react-native'
import { afterEach, expect, it, jest } from '@jest/globals'
import { render } from '@testing-library/react-native'
import { messageSearchAvailable } from './search-availability'

jest.mock('expo-router', () => {
  const ReactModule = require('react')
  const Native = require('react-native')
  return {
    useLocalSearchParams: () => ({ id: mockID }),
    Redirect: ({ href }: { href: string }) => ReactModule.createElement(Native.Text, null, `redirect:${href}`),
  }
})
jest.mock('@/features/im/messages/HistorySearchScreen', () => {
  const ReactModule = require('react')
  const Native = require('react-native')
  return { __esModule: true, default: ({ id }: { id: string }) => ReactModule.createElement(Native.Text, null, `search:${id}`) }
})

const originalPlatform = Platform.OS
let mockID = 'n_a b'
afterEach(() => {
  Platform.OS = originalPlatform
})

it('offers message search on phones but not on web or the desktop app', () => {
  expect(messageSearchAvailable('n_notice', 'ios')).toBe(true)
  expect(messageSearchAvailable('n_notice', 'android')).toBe(true)
  expect(messageSearchAvailable('n_notice', 'web')).toBe(false)
})

it('does not offer it in an end-to-end encrypted chat, kept as ciphertext only', () => {
  expect(messageSearchAvailable('si_a_b', 'android')).toBe(false)
  expect(messageSearchAvailable('sg_123', 'ios')).toBe(false)
})

it('sends a typed search URL on web back to the conversation settings', async () => {
  Platform.OS = 'web'
  const SearchRoute = require('@/app/chats/search/[id]').default
  const view = await render(<SearchRoute />)
  expect(view.getByText('redirect:/chats/conversation/n_a%20b')).toBeTruthy()
  expect(view.queryByText(/^search:/)).toBeNull()
})

it('still opens search on phones', async () => {
  Platform.OS = 'ios'
  const SearchRoute = require('@/app/chats/search/[id]').default
  const view = await render(<SearchRoute />)
  expect(view.getByText('search:n_a b')).toBeTruthy()
  expect(view.queryByText(/^redirect:/)).toBeNull()
})

it('sends a typed search URL for an encrypted chat back to its settings', async () => {
  Platform.OS = 'android'
  mockID = 'si_a b'
  try {
    const SearchRoute = require('@/app/chats/search/[id]').default
    const view = await render(<SearchRoute />)
    expect(view.getByText('redirect:/chats/conversation/si_a%20b')).toBeTruthy()
  } finally {
    mockID = 'n_a b'
  }
})
