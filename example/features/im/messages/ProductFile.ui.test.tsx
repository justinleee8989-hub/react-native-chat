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
jest.mock('../shared/ProductToast', () => ({ showProductToast: jest.fn() }))
jest.mock('../infrastructure/sent-file-copies', () => ({ sentFileRoots: () => ['file:///cache/openim-'] }))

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
it('uses the native share sheet for the copy of a file this device sent', async () => {
  const { isAvailableAsync, shareAsync } = require('expo-sharing')
  isAvailableAsync.mockResolvedValue(true)
  shareAsync.mockResolvedValue(undefined)
  const view = await render(<ProductFile position='right' currentMessage={{ _id: 'local-file', text: '', createdAt: new Date(), user: { _id: 'me' }, file: { uri: 'file:///cache/openim-1-qa.txt', name: 'qa.txt', mimeType: 'text/plain' } }} />)
  await fireEvent(view.getByRole('button'), 'accessibilityTap')
  await waitFor(() => expect(shareAsync).toHaveBeenCalledWith('file:///cache/openim-1-qa.txt', { mimeType: 'text/plain', dialogTitle: 'qa.txt' }))
})

it.each(['file:///cache/openim-1-qa.txt', 'file:///data/user/0/app/files/keys.db'])('never shares or opens a local path a received file message names: %s', async uri => {
  const { isAvailableAsync, shareAsync } = require('expo-sharing')
  isAvailableAsync.mockResolvedValue(true)
  jest.mocked(shareAsync).mockClear()
  const openURL = jest.spyOn(Linking, 'openURL').mockClear()
  const view = await render(<ProductFile position='left' currentMessage={{ _id: uri, text: '', createdAt: new Date(), user: { _id: 'peer' }, file: { uri, name: 'qa.txt' } }} />)
  await fireEvent(view.getByRole('button'), 'accessibilityTap')
  await waitFor(() => expect(view.getByText('文件暂时无法打开，请重试')).toBeTruthy())
  expect(shareAsync).not.toHaveBeenCalled()
  expect(openURL).not.toHaveBeenCalled()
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

it('says so when the desktop app only showed the file in its folder', async () => {
  const { openChatFile } = jest.requireMock<typeof import('./chat-file')>('./chat-file')
  const { showProductToast } = jest.requireMock<typeof import('../shared/ProductToast')>('../shared/ProductToast')
  jest.mocked(openChatFile).mockResolvedValue('revealed')
  const media = { url: 'https://files.example.test/c', mime: 'application/x-sh', name: 'run.sh', size: 8, width: 0, height: 0, duration: 0, key: 'k', noncePrefix: 'n', kind: 'file' as const }
  const view = await render(<ProductFile encryptedAttachment={media} currentMessage={{ _id: 'script', text: '', createdAt: new Date(), user: { _id: 'peer' }, file: { uri: '', name: media.name, size: media.size } }} />)
  await fireEvent(view.getByRole('button'), 'accessibilityTap')
  await waitFor(() => expect(showProductToast).toHaveBeenCalledWith('这类文件不会直接打开，已在文件夹中显示'))
  expect(view.queryByText('文件暂时无法打开，请重试')).toBeNull()
})
