import { AppState, type AppStateStatus } from 'react-native'
import { beforeEach, expect, it, jest } from '@jest/globals'
import { act, renderHook } from '@testing-library/react-native'
import { provideConnectionStatus } from '../application/connection-status'
import { openProtectedChatFile } from '../application/store'
import type { EncryptedAttachmentDescriptor } from '../domain/types'
import { useProtectedMedia } from './useProtectedMedia'

jest.mock('../application/store', () => ({ openProtectedChatFile: jest.fn() }))
const open = jest.mocked(openProtectedChatFile)
const media: EncryptedAttachmentDescriptor = { url: 'https://files.test/sealed', mime: 'image/jpeg', name: 'image.jpg',
  kind: 'image', thumb: 'https://files.test/thumb', thumbSize: 20, size: 100, width: 10, height: 10, duration: 0, key: 'key', noncePrefix: 'nonce' }
let change: (state: AppStateStatus) => void
beforeEach(() => {
  open.mockReset()
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, callback) => {
    change = callback
    return { remove: jest.fn() }
  })
})

it('does not download originals until requested', async () => {
  const view = await renderHook(() => useProtectedMedia(media, 'original', false))
  expect(open).not.toHaveBeenCalled()
  expect(view.result.current.uri).toBeUndefined()
  await view.unmount()
})

it('disposes a late decrypted file after its row has unmounted', async () => {
  let finish: (value: Awaited<ReturnType<typeof openProtectedChatFile>>) => void = () => {}
  open.mockReturnValue(new Promise(resolve => {
    finish = resolve
  }))
  const view = await renderHook(() => useProtectedMedia(media, 'thumbnail', true))
  await view.unmount()
  const dispose = jest.fn()
  await act(async () => {
    finish({ uri: 'file:///private/thumbnail', dispose })
  })
  expect(dispose).toHaveBeenCalledTimes(1)
})

it('clears decrypted files in the background and obtains a new URI on foreground', async () => {
  const first = { uri: 'file:///private/first', dispose: jest.fn() }
  const second = { uri: 'file:///private/second', dispose: jest.fn() }
  open.mockResolvedValueOnce(first).mockResolvedValueOnce(second)
  const view = await renderHook(() => useProtectedMedia(media, 'thumbnail', true))
  expect(view.result.current.uri).toBe(first.uri)
  await act(async () => {
    change('background')
  })
  expect(first.dispose).toHaveBeenCalledTimes(1)
  expect(view.result.current.uri).toBeUndefined()
  await act(async () => {
    change('active')
  })
  expect(view.result.current.uri).toBe(second.uri)
  await view.unmount()
  expect(second.dispose).toHaveBeenCalledTimes(1)
})

it('loads a preview again once the server can be reached after it failed', async () => {
  let now: 'offline' | 'connected' = 'offline'
  const listeners = new Set<() => void>()
  provideConnectionStatus({ status: () => now, subscribe: listener => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  } })
  open.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ uri: 'file:///thumb', dispose: jest.fn() })
  const view = await renderHook(() => useProtectedMedia(media, 'thumbnail', true))
  await act(async () => {})
  expect(view.result.current.error).toBe(true)
  now = 'connected'
  await act(async () => listeners.forEach(listener => listener()))
  expect(open).toHaveBeenCalledTimes(2)
  expect(view.result.current.uri).toBe('file:///thumb')
  await view.unmount()
})
