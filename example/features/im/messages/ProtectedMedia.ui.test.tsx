import React from 'react'
import { expect, it, jest } from '@jest/globals'
import { fireEvent, render } from '@testing-library/react-native'
import type { EncryptedAttachmentDescriptor } from '../domain/types'
import { ProtectedMedia } from './ProtectedMedia'

const mockLoaded: Record<string, { uri?: string, error?: boolean }> = {}
const mockRequested: string[] = []
const mockRetried: string[] = []
jest.mock('./useProtectedMedia', () => ({
  useProtectedMedia: (_media: unknown, role: string, enabled: boolean) => {
    if (enabled)
      mockRequested.push(role)
    return { ...(enabled ? mockLoaded[role] : undefined), retry: () => mockRetried.push(role) }
  },
}))
jest.mock('../shared/ProductToast', () => ({ showProductToast: jest.fn() }))
jest.mock('./ProtectedMediaPlayer', () => ({ ProtectedMediaPlayer: () => null }))
jest.mock('./ProductImagePreview', () => ({ ProductImagePreview: ({ uri }: { uri: string }) => {
  const { Text } = require('react-native')
  return require('react').createElement(Text, null, `preview ${uri}`)
} }))
jest.mock('expo-image', () => ({ Image: jest.requireActual<typeof import('react-native')>('react-native').Image }))
jest.mock('react-native-gesture-handler', () => ({ GestureDetector: ({ children }: { children: React.ReactNode }) => children, useTapGesture: (options: unknown) => options }))
jest.mock('../i18n', () => ({ useT: () => (key: string) => key }))
jest.mock('../ui/theme', () => ({ useProductTheme: () => ({ text: '#000', text2: '#666', surface2: '#eee' }) }))
jest.mock('../ui/ProductChatTheme', () => ({ useSentPartColor: () => '#fff' }))
jest.mock('../ui/preferences', () => ({ useProductLayout: () => ({ desktop: false }) }))
jest.mock('../ui/ProductIcon', () => ({ ProductIcon: () => null }))

const photo: EncryptedAttachmentDescriptor = { url: 'https://files.test/sealed', mime: 'image/jpeg', name: 'photo.jpg',
  kind: 'image', thumb: 'https://files.test/thumb', thumbSize: 20, size: 100, width: 300, height: 600, duration: 0, key: 'key', noncePrefix: 'nonce' }

it('shows a photo as its thumbnail, in its shape and without its name, and opens the original full screen', async () => {
  mockLoaded.thumbnail = { uri: 'file:///thumb.jpg' }
  mockLoaded.original = { uri: 'file:///photo.jpg' }
  const view = await render(<ProtectedMedia media={photo} message={{} as never} position='left' />)
  expect(view.queryByText('photo.jpg')).toBeNull()
  expect(view.queryByText('e2ee.openMedia')).toBeNull()
  const tile = view.getByLabelText('photo.jpg')
  expect(tile.props.style).toEqual(expect.arrayContaining([{ width: 170, height: 220 }]))
  expect(mockRequested).not.toContain('original')
  await fireEvent(tile, 'accessibilityTap')
  expect(mockRequested).toContain('original')
  expect(view.getByText('preview file:///photo.jpg')).toBeTruthy()
})

it('loads the original again on each opening, so one that failed is tried again, not said again', async () => {
  mockLoaded.thumbnail = { uri: 'file:///thumb.jpg' }
  mockLoaded.original = { error: true }
  mockRetried.length = 0
  const view = await render(<ProtectedMedia media={photo} message={{} as never} position='left' />)
  const { showProductToast } = jest.requireMock<{ showProductToast: jest.Mock }>('../shared/ProductToast')
  await fireEvent(view.getByLabelText('photo.jpg'), 'accessibilityTap')
  expect(mockRetried).toEqual(['original'])
  expect(showProductToast).toHaveBeenCalledWith('file.openFailed')
  await fireEvent(view.getByLabelText('photo.jpg'), 'accessibilityTap')
  expect(mockRetried).toEqual(['original', 'original'])
})
