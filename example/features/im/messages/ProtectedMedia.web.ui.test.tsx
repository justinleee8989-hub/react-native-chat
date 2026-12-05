import React from 'react'
import { expect, it, jest } from '@jest/globals'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import { type ConnectionStatus, provideConnectionStatus } from '../application/connection-status'
import { coverFrame, ProtectedMedia } from './ProtectedMedia.web'

const mockMounts: { element: unknown, role: string, failed: () => void }[] = []
const mockState = { session: { userID: 'u1', imToken: 't' }, config: { chat: 'https://chat.example.test' } }
jest.mock('../application/store', () => ({
  useOpenIM: () => mockState,
  captureOpenIMSession: () => () => true,
}))
jest.mock('../infrastructure/openim/client.web', () => ({
  getWebEncryptionSession: async () => ({
    mountMedia: async (element: unknown, _media: unknown, failed: () => void, role: string) => {
      mockMounts.push({ element, role, failed })
      return () => {}
    },
  }),
}))
jest.mock('expo-router', () => ({ useFocusEffect: (effect: () => () => void) => require('react').useEffect(effect, [effect]) }))
jest.mock('../i18n', () => ({ useT: () => (key: string) => key }))
jest.mock('../ui/theme', () => ({ useProductTheme: () => ({ text: '#000', text2: '#666' }) }))
jest.mock('../ui/ProductChatTheme', () => ({ useSentPartColor: () => '#fff' }))
jest.mock('../ui/preferences', () => ({ useProductLayout: () => ({ desktop: true }) }))
jest.mock('../ui/ProductIcon', () => ({ ProductIcon: () => null }))
jest.mock('./ProductImagePreview', () => ({ ProductImagePreview: ({ children }: { children: React.ReactNode }) => children }))
jest.mock('../ui/primitives', () => ({
  ProductButton: ({ title, onPress }: { title: string, onPress: () => void }) => {
    const { Pressable, Text } = require('react-native')
    return require('react').createElement(Pressable, { onPress }, require('react').createElement(Text, null, title))
  },
}))

it('shows the thumbnail without a name, and opens the original full size in a new iframe', async () => {
  const media = { kind: 'image', name: 'photo.jpeg', mime: 'image/jpeg', size: 10, url: 'https://o.test/a', thumb: 'https://o.test/t', thumbSize: 4 } as any
  Object.assign(globalThis, { document: { visibilityState: 'visible', addEventListener () {}, removeEventListener () {} } })
  const view = await render(<ProtectedMedia media={media} message={{} as any} />)
  await waitFor(() => expect(mockMounts.map(mount => mount.role)).toEqual(['thumbnail']))
  expect(view.queryByText('photo.jpeg')).toBeNull()
  expect(view.queryByText('e2ee.openMedia')).toBeNull()
  await fireEvent.press(view.getByLabelText('photo.jpeg'))
  await waitFor(() => expect(mockMounts.map(mount => mount.role)).toEqual(['thumbnail', 'original']))
  // Reusing the element would make the player URL a same-document hash change.
  expect(mockMounts[1].element).toBeTruthy()
  expect(mockMounts[1].element).not.toBe(mockMounts[0].element)
})

it('sizes the preview frame in the picture shape, covering its tile', () => {
  expect(coverFrame(300, 600, { width: 220, height: 290 })).toEqual({ left: 0, top: -75, width: 220, height: 440 })
  expect(coverFrame(800, 400, { width: 280, height: 200 })).toEqual({ left: -60, top: 0, width: 400, height: 200 })
  expect(coverFrame(undefined, 0, { width: 280, height: 200 })).toEqual({ left: 0, top: 0, width: 280, height: 200 })
})

it('loads a thumbnail that failed offline again once the server can be reached', async () => {
  mockMounts.length = 0
  let now: ConnectionStatus = 'offline'
  const listeners = new Set<() => void>()
  provideConnectionStatus({ status: () => now, subscribe: listener => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  } })
  const media = { kind: 'image', name: 'late.jpeg', mime: 'image/jpeg', size: 10, url: 'https://o.test/b', thumb: 'https://o.test/u', thumbSize: 4 } as any
  Object.assign(globalThis, { document: { visibilityState: 'visible', addEventListener () {}, removeEventListener () {} } })
  await render(<ProtectedMedia media={media} message={{} as any} />)
  await waitFor(() => expect(mockMounts).toHaveLength(1))
  await act(async () => mockMounts[0].failed())
  expect(mockMounts).toHaveLength(1)
  await act(async () => {
    now = 'connected'
    listeners.forEach(listener => listener())
  })
  await waitFor(() => expect(mockMounts.map(mount => mount.role)).toEqual(['thumbnail', 'thumbnail']))
})
