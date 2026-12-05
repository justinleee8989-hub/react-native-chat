import React, { useImperativeHandle, useLayoutEffect, useState } from 'react'
import { AppState, View } from 'react-native'
import { afterEach, beforeEach, expect, it, jest } from '@jest/globals'
import { act, fireEvent, render } from '@testing-library/react-native'
import { randomUUID } from 'expo-crypto'
import type { EncryptedAttachmentDescriptor } from '../domain/types'
import { createNativeMediaReadLease } from '../infrastructure/e2ee/native-media-lease'
import { ProtectedMediaPlayer } from './ProtectedMediaPlayer'

type Mocked = ReturnType<typeof jest.fn<() => Promise<void>>>
type Handle = { respond: Mocked, play: Mocked, pause: Mocked, close: Mocked }
type NativeProps = {
  ref: React.Ref<Handle>
  source: { lease: string, autoPlay: boolean }
  controls: boolean
  onRead: (event: { nativeEvent: unknown }) => void
  onFailure: () => void
  onStatus: (event: { nativeEvent: { playing: boolean, position: number, duration: number } }) => void
  onClose: () => void
}
const mockViews: { props: NativeProps, handle: Handle }[] = []
const mockLeases: { receive: ReturnType<typeof jest.fn>, cancel: ReturnType<typeof jest.fn>, close: ReturnType<typeof jest.fn> }[] = []
const mockSession = { userID: 'synthetic', chatToken: 'fixture', imToken: 'fixture' }
let mockCurrent = true
function MockNativeView (props: NativeProps) {
  const [handle] = useState(() => ({
    respond: jest.fn<() => Promise<void>>().mockResolvedValue(),
    play: jest.fn<() => Promise<void>>().mockResolvedValue(),
    pause: jest.fn<() => Promise<void>>().mockResolvedValue(),
    close: jest.fn<() => Promise<void>>().mockResolvedValue(),
  }))
  useImperativeHandle(props.ref, () => handle, [handle])
  useLayoutEffect(() => {
    mockViews.push({ props, handle })
  }, [props, handle])
  return <View testID={props.source.lease} />
}
jest.mock('expo', () => ({ requireOptionalNativeModule: () => ({}), requireNativeView: () => MockNativeView }))
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn() }))
jest.mock('expo-router', () => ({ useFocusEffect: (callback: () => void) => {
  jest.requireActual<typeof import('react')>('react').useEffect(callback, [callback])
} }))
jest.mock('../application/store', () => ({ useOpenIM: () => ({ session: mockSession, config: { chat: 'https://qa.invalid', api: 'https://api.qa.invalid' } }), captureOpenIMSession: () => () => mockCurrent }))
jest.mock('../ui/theme', () => ({ useProductTheme: () => ({ text2: '#111' }) }))
jest.mock('../ui/primitives', () => ({ ProductButton: () => null }))
jest.mock('../ui/ProductChatTheme', () => ({ useSentPartColor: () => '#fff' }))
jest.mock('./ProductAudio', () => ({
  AudioControls: ({ isPlaying, isDisabled, duration, onToggle }: { isPlaying: boolean, isDisabled: boolean, duration: number, onToggle: () => void }) => {
    const { Pressable: MockPressable, Text: MockText } = jest.requireActual<typeof import('react-native')>('react-native')
    return <MockPressable testID='voice' disabled={isDisabled} onPress={onToggle}><MockText>{`${isPlaying ? 'pause' : 'play'} ${duration}`}</MockText></MockPressable>
  },
}))
jest.mock('../infrastructure/e2ee/media-range.native', () => ({ createEncryptedMediaReader: () => jest.fn() }))
jest.mock('../infrastructure/e2ee/native-media-lease', () => ({ createNativeMediaReadLease: jest.fn() }))
const media = { kind: 'video', url: 'https://qa.invalid/ciphertext', size: 32, key: 'fixture', noncePrefix: 'fixture', mime: 'video/mp4', name: 'fixture.mp4', width: 1, height: 1, duration: 1 } as EncryptedAttachmentDescriptor

beforeEach(() => {
  mockViews.length = 0
  mockLeases.length = 0
  mockCurrent = true
  Object.defineProperty(AppState, 'currentState', { configurable: true, value: 'active' })
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() })
  let index = 0
  jest.mocked(randomUUID).mockImplementation(() => `00000000-0000-0000-0000-${String(++index).padStart(12, '0')}`)
  jest.mocked(createNativeMediaReadLease).mockImplementation(() => {
    const lease = { receive: jest.fn<() => Promise<void>>().mockResolvedValue(), cancel: jest.fn(), close: jest.fn() }
    mockLeases.push(lease)
    return lease
  })
})
afterEach(() => {
  jest.restoreAllMocks()
})

it('closes only the old native view when media changes and fences its late events and responses', async () => {
  const view = await render(<ProtectedMediaPlayer media={media} />)
  const old = mockViews.at(-1)!
  const oldLease = mockLeases[0]
  const oldOptions = jest.mocked(createNativeMediaReadLease).mock.calls[0][0]
  await view.rerender(<ProtectedMediaPlayer media={{ ...media, name: 'next.mp4' }} />)
  const next = mockViews.at(-1)!
  expect(next.handle).not.toBe(old.handle)
  expect(old.handle.close).toHaveBeenCalledTimes(1)
  expect(oldLease.close).toHaveBeenCalledTimes(1)
  expect(next.handle.close).not.toHaveBeenCalled()
  await act(async () => {
    old.props.onRead({ nativeEvent: {} })
    old.props.onFailure()
    await oldOptions.respond('old', 'request', null)
  })
  expect(oldLease.receive).not.toHaveBeenCalled()
  expect(old.handle.respond).not.toHaveBeenCalled()
  expect(next.handle.respond).not.toHaveBeenCalled()
  expect(next.handle.close).not.toHaveBeenCalled()
  expect(view.getByTestId(next.props.source.lease)).toBeTruthy()
  await view.unmount()
  expect(next.handle.close).toHaveBeenCalledTimes(1)
  expect(old.handle.close).toHaveBeenCalledTimes(1)
})

it('never publishes a late range result after account ownership is lost', async () => {
  const view = await render(<ProtectedMediaPlayer media={media} />)
  const current = mockViews.at(-1)!
  const options = jest.mocked(createNativeMediaReadLease).mock.calls[0][0]
  mockCurrent = false
  await options.respond(current.props.source.lease, 'request', 'synthetic')
  expect(current.handle.respond).not.toHaveBeenCalled()
  await view.unmount()
  expect(current.handle.close).toHaveBeenCalledTimes(1)
  expect(mockLeases[0].close).toHaveBeenCalledTimes(1)
})

const voice = { ...media, kind: 'voice', mime: 'audio/mp4', name: 'voice.m4a', duration: 3 } as EncryptedAttachmentDescriptor

it('plays a voice note through its own controls over a hidden system player, started once', async () => {
  const view = await render(<ProtectedMediaPlayer media={voice} autoPlay />)
  const first = mockViews.at(-1)!
  expect(first.props.controls).toBe(false)
  expect(first.props.source.autoPlay).toBe(true)
  expect(view.getByText('play 3')).toBeTruthy()
  await act(async () => first.props.onStatus({ nativeEvent: { playing: true, position: 1.2, duration: 3.4 } }))
  expect(view.getByText('pause 1.2')).toBeTruthy()
  await fireEvent.press(view.getByTestId('voice'))
  expect(first.handle.pause).toHaveBeenCalledTimes(1)
  await act(async () => first.props.onStatus({ nativeEvent: { playing: false, position: 0, duration: 3.4 } }))
  await fireEvent.press(view.getByTestId('voice'))
  expect(first.handle.play).toHaveBeenCalledTimes(1)
  // A player made again for the same note (retry, back from the background) does not start by itself.
  await act(async () => first.props.onFailure())
  await view.rerender(<ProtectedMediaPlayer media={{ ...voice }} autoPlay />)
  expect(mockViews.at(-1)!.props.source.autoPlay).toBe(false)
  await view.unmount()
})

it('gives the media back when the native view closes itself, and ignores that after unmount', async () => {
  const onClosed = jest.fn()
  const view = await render(<ProtectedMediaPlayer media={media} onClosed={onClosed} />)
  const current = mockViews.at(-1)!
  expect(current.props.controls).toBe(true)
  await act(async () => current.props.onClose())
  expect(onClosed).toHaveBeenCalledTimes(1)
  expect(mockLeases[0].close).toHaveBeenCalled()
  expect(current.handle.close).toHaveBeenCalledTimes(1)
  await view.unmount()
  current.props.onClose()
  expect(onClosed).toHaveBeenCalledTimes(1)
})
