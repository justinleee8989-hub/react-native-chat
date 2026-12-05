import React from 'react'
import { Linking } from 'react-native'
import { expect, it, jest } from '@jest/globals'
import { fireEvent, render, waitFor } from '@testing-library/react-native'
import { ProductFile } from './ProductFile'
jest.mock('./ProtectedMediaPlayer', () => ({ ProtectedMediaPlayer: () => null }))
jest.mock('expo-image', () => ({ Image: jest.requireActual<typeof import('react-native')>('react-native').Image }))
jest.mock('expo-localization', () => ({
  getLocales: () => [{ languageTag: 'zh-CN' }],
  useLocales: () => [{ languageTag: 'zh-CN' }],
}))
jest.mock('../application/store', () => ({ openProtectedChatFile: jest.fn() }))
jest.mock('./chat-file', () => ({ openChatFile: jest.fn(), isUserCancel: jest.fn() }))

jest.mock('../ui/theme', () => ({ useProductTheme: () => ({ text: '#111', onAccent: '#fff', accent: '#06f', accentWeak: '#eef', danger: '#f00' }) }))
jest.mock('../ui/ProductIcon', () => ({ ProductIcon: () => null }))
jest.mock('react-native-gesture-handler', () => ({ GestureDetector: ({ children }: { children: React.ReactNode }) => children, useTapGesture: (options: unknown) => options }))
it('opens the original attachment and surfaces download failures', async () => {
  jest.spyOn(Linking, 'openURL').mockRejectedValue(new Error('offline'))
  const view = await render(<ProductFile currentMessage={{ _id: 'file-id', text: '', createdAt: new Date(), user: { _id: 'me' }, file: { uri: 'http://127.0.0.1:10005/file.txt', name: '验收.txt', size: 91 } }} position='right' />)
  await fireEvent(view.getByRole('button'), 'accessibilityTap')
  expect(Linking.openURL).toHaveBeenCalledWith('http://127.0.0.1:10005/file.txt')
  await waitFor(() => expect(view.getByText('文件暂时无法打开，请重试')).toBeTruthy())
})

jest.mock('expo-sharing', () => ({ isAvailableAsync: jest.fn(), shareAsync: jest.fn() }))
it('uses the native share sheet for an on-device attachment', async () => {
  const { isAvailableAsync, shareAsync } = require('expo-sharing')
  isAvailableAsync.mockResolvedValue(true)
  shareAsync.mockResolvedValue(undefined)
  const view = await render(<ProductFile currentMessage={{ _id: 'local-file', text: '', createdAt: new Date(), user: { _id: 'me' }, file: { uri: 'file:///local/qa.txt', name: 'qa.txt', mimeType: 'text/plain' } }} />)
  await fireEvent(view.getByRole('button'), 'accessibilityTap')
  await waitFor(() => expect(shareAsync).toHaveBeenCalledWith('file:///local/qa.txt', { mimeType: 'text/plain', dialogTitle: 'qa.txt' }))
})

it('opens an encrypted attachment through the chat file actions, and a closed picker is no failure', async () => {
  const { isUserCancel, openChatFile } = jest.requireMock<typeof import('./chat-file')>('./chat-file')
  jest.mocked(isUserCancel).mockReturnValue(true)
  jest.mocked(openChatFile).mockRejectedValue(new Error('cancelled'))
  const media = {
    url: 'https://files.example.test/ciphertext',
    mime: 'text/plain',
    name: 'encrypted.txt',
    size: 32, width: 0, height: 0, duration: 0,
    key: 'test-key', noncePrefix: 'test-nonce', kind: 'file' as const,
  }
  const view = await render(<ProductFile encryptedAttachment={media} currentMessage={{
    _id: 'encrypted-file', text: '', createdAt: new Date(), user: { _id: 'me' },
    file: { uri: '', name: media.name, size: media.size },
  }}
  />)
  expect(view.queryByText('保存文件')).toBeNull()
  await fireEvent(view.getByRole('button'), 'accessibilityTap')
  await waitFor(() => expect(openChatFile).toHaveBeenCalledWith(media))
  await waitFor(() => expect(view.getByRole('button').props.accessibilityState).toEqual({ busy: false }))
  expect(view.queryByText('文件暂时无法打开，请重试')).toBeNull()
})
