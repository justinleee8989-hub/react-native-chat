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
jest.mock('../shared/ProductToast', () => ({ showProductToast: (text: string) => mockToasts.push(text) }))
const mockToasts: string[] = []
// The phones' voice note control: its label says what a press does, and whether it is loading.
jest.mock('./ProductAudio', () => ({
  AudioControls: ({ isPlaying, loading, onToggle }: { isPlaying: boolean, loading: boolean, onToggle: () => void }) => {
    const { Pressable } = require('react-native')
    return require('react').createElement(Pressable, { accessibilityLabel: `${isPlaying ? 'pause' : 'play'}${loading ? ' loading' : ''}`, onPress: onToggle })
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

it('shows a voice note as a play button, loads it on a press, then plays and pauses it in its hidden frame', async () => {
  mockMounts.length = 0
  const listeners = new Set<(event: unknown) => void>()
  Object.assign(globalThis, {
    document: { visibilityState: 'visible', addEventListener () {}, removeEventListener () {} },
    location: { origin: 'app://xim' },
    addEventListener: (_: string, listener: (event: unknown) => void) => listeners.add(listener),
    removeEventListener: (_: string, listener: (event: unknown) => void) => listeners.delete(listener),
  })
  const media = { kind: 'voice', name: 'v.m4a', mime: 'audio/mp4', size: 10, url: 'https://o.test/v', duration: 3 } as any
  const view = await render(<ProtectedMedia media={media} message={{} as any} position='right' />)
  // Nothing loads, and there is no 点击加载, until it is asked to play.
  expect(view.queryByText('e2ee.openMedia')).toBeNull()
  expect(mockMounts).toHaveLength(0)
  await fireEvent.press(view.getByLabelText('play'))
  await waitFor(() => expect(mockMounts.map(mount => mount.role)).toEqual(['original']))
  expect(view.getByLabelText('play loading')).toBeTruthy()

  // The player says it plays: the button pauses it.
  const sent: unknown[] = []
  const frame = Object.assign(mockMounts[0].element as object, { src: '/xim-e2ee/v9/media/player.html#abc', contentWindow: { postMessage: (data: unknown) => sent.push(data) } }) as { contentWindow: unknown }
  const say = (data: object) => act(async () => listeners.forEach(listener => listener({ origin: 'app://xim', source: frame.contentWindow, data: { token: 'abc', ...data } })))
  await say({ type: 'xim:media:state', playing: true })
  await fireEvent.press(view.getByLabelText('pause'))
  expect(sent).toEqual([{ type: 'xim:media:control', token: 'abc', play: false }])
  // Another page's word is not heard.
  await act(async () => listeners.forEach(listener => listener({ origin: 'https://evil.test', source: frame.contentWindow, data: { type: 'xim:media:state', token: 'abc', playing: true } })))
  await say({ type: 'xim:media:state', playing: false })
  await fireEvent.press(view.getByLabelText('play'))
  expect(sent).toEqual([{ type: 'xim:media:control', token: 'abc', play: false }, { type: 'xim:media:control', token: 'abc', play: true }])
  expect(mockMounts).toHaveLength(1)

  // It could not be loaded: said, as on the phones, and a press tries again.
  await act(async () => mockMounts[0].failed())
  expect(mockToasts).toEqual(['file.openFailed'])
  await fireEvent.press(view.getByLabelText('play'))
  await waitFor(() => expect(mockMounts).toHaveLength(2))
})

it('plays one voice note at a time: the one that starts pauses the one that played', async () => {
  mockMounts.length = 0
  const listeners = new Set<(event: unknown) => void>()
  Object.assign(globalThis, {
    document: { visibilityState: 'visible', addEventListener () {}, removeEventListener () {} },
    location: { origin: 'app://xim' },
    addEventListener: (_: string, listener: (event: unknown) => void) => listeners.add(listener),
    removeEventListener: (_: string, listener: (event: unknown) => void) => listeners.delete(listener),
  })
  const voice = (name: string) => ({ kind: 'voice', name, mime: 'audio/mp4', size: 10, url: `https://o.test/${name}`, duration: 3 }) as any
  // Both in one chat (one rendered tree).
  const view = await render(<>
    <ProtectedMedia media={voice('a.m4a')} message={{} as any} />
    <ProtectedMedia media={voice('b.m4a')} message={{} as any} />
  </>)
  const sent: unknown[][] = [[], []]
  const frames: { contentWindow: unknown }[] = []
  for (const index of [0, 1]) {
    await fireEvent.press(view.getAllByLabelText(/^(play|pause)/)[index])
    await waitFor(() => expect(mockMounts).toHaveLength(index + 1))
    frames.push(Object.assign(mockMounts[index].element as object, { src: `/p#t${index}`, contentWindow: { postMessage: (data: unknown) => sent[index].push(data) } }))
    await act(async () => listeners.forEach(listener => listener({ origin: 'app://xim', source: frames[index].contentWindow, data: { type: 'xim:media:state', token: `t${index}`, playing: true } })))
  }
  expect(sent).toEqual([[{ type: 'xim:media:control', token: 't0', play: false }], []])
})

it('shows a small photo sent without a thumbnail as itself, not an icon to click; a large one stays an icon', async () => {
  mockMounts.length = 0
  Object.assign(globalThis, { document: { visibilityState: 'visible', addEventListener () {}, removeEventListener () {} } })
  const photo = (size: number) => ({ kind: 'image', name: `p${size}.png`, mime: 'image/png', size, url: `https://o.test/${size}` }) as any
  await render(<ProtectedMedia media={photo(50_000)} message={{} as any} />)
  await waitFor(() => expect(mockMounts.map(mount => mount.role)).toEqual(['original']))
  mockMounts.length = 0
  await render(<ProtectedMedia media={photo(20 * 1024 * 1024)} message={{} as any} />)
  await new Promise(resolve => setTimeout(resolve, 10))
  expect(mockMounts).toEqual([])
})
