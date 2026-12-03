import React from 'react'
import { expect, it, jest } from '@jest/globals'
import { fireEvent, render, waitFor } from '@testing-library/react-native'
import { ProtectedMedia } from './ProtectedMedia.web'

const mockMounts: { element: unknown, role: string }[] = []
jest.mock('../application/store', () => ({
  useOpenIM: () => ({ session: { userID: 'u1', imToken: 't' }, config: { chat: 'https://chat.example.test' } }),
  captureOpenIMSession: () => () => true,
}))
jest.mock('../infrastructure/openim/client.web', () => ({
  getWebEncryptionSession: async () => ({
    mountMedia: async (element: unknown, _media: unknown, _failed: unknown, role: string) => {
      mockMounts.push({ element, role })
      return () => {}
    },
  }),
}))
jest.mock('expo-router', () => ({ useFocusEffect: (effect: () => () => void) => require('react').useEffect(effect, [effect]) }))
jest.mock('../i18n', () => ({ useT: () => (key: string) => key }))
jest.mock('../ui/theme', () => ({ useProductTheme: () => ({ text: '#000', text2: '#666' }) }))
jest.mock('../ui/ProductChatTheme', () => ({ useSentPartColor: () => '#fff' }))
jest.mock('../ui/primitives', () => ({
  ProductButton: ({ title, onPress }: { title: string, onPress: () => void }) => {
    const { Pressable, Text } = require('react-native')
    return require('react').createElement(Pressable, { onPress }, require('react').createElement(Text, null, title))
  },
}))

it('opens the original in a new iframe, not the one that showed the thumbnail', async () => {
  const media = { kind: 'image', name: 'photo.jpeg', mime: 'image/jpeg', size: 10, url: 'https://o.test/a', thumb: 'https://o.test/t', thumbSize: 4 } as any
  Object.assign(globalThis, { document: { visibilityState: 'visible', addEventListener () {}, removeEventListener () {} } })
  const view = await render(<ProtectedMedia media={media} message={{} as any} />)
  await waitFor(() => expect(mockMounts.map(mount => mount.role)).toEqual(['thumbnail']))
  await fireEvent.press(view.getByText('e2ee.openMedia'))
  await waitFor(() => expect(mockMounts.map(mount => mount.role)).toEqual(['thumbnail', 'original']))
  // Reusing the element would make the player URL a same-document hash change.
  expect(mockMounts[1].element).toBeTruthy()
  expect(mockMounts[1].element).not.toBe(mockMounts[0].element)
})
