import React from 'react'
import { expect, it, jest } from '@jest/globals'
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import ConversationAssetsScreen from './ConversationAssetsScreen'

const media = (kind: 'image' | 'file', name: string) => ({ kind, name, size: 2048, url: `https://cdn.example/${name}`, key: 'k', noncePrefix: 'n', mime: 'application/octet-stream', width: 0, height: 0, duration: 0 })
const onePage = {
  assets: [
    { id: 'image:p', kind: 'image', messageID: 'p', sendTime: 2, title: 'photo.png', media: media('image', 'photo.png') },
    { id: 'file:f', kind: 'file', messageID: 'f', sendTime: 1, title: 'a.pdf', size: 2048, media: media('file', 'a.pdf') },
  ],
  done: true,
}
// The pages the history gives, one per read; the one page above unless a test says otherwise.
let mockPages: unknown[] = []
let mockReads = 0
const mockLoadNext = async () => {
  mockReads += 1
  return mockPages.shift() ?? onePage
}
const mockOpened: unknown[] = []
const mockDismissed: unknown[] = []

// The store hands out the same state until it changes.
const mockState = {
  session: { userID: 'me', imToken: 'token' },
  config: { chat: 'https://chat.example' },
  conversations: [{ conversationID: 'sg_group', groupID: 'group', showName: 'QA' }],
}
jest.mock('../application/store', () => ({ useOpenIM: () => mockState }))
jest.mock('./assets-service', () => ({ createConversationAssetsPager: () => ({ loadNext: mockLoadNext }) }))
// The menu is gone when the file opens: iOS shows the file over it, and closing it after closes both.
jest.mock('./chat-file', () => ({
  isUserCancel: () => false,
  openChatFile: async (value: unknown) => {
    // Shown once decrypted, which takes a while.
    await new Promise(resolve => setTimeout(resolve, 0))
    mockOpened.push({ value, menuOpen: mockMenuOpen() })
  },
}))
let mockMenuOpen = () => false
jest.mock('./ProtectedMedia', () => {
  const Native = require('react-native')
  return {
    ProtectedThumbnail: ({ media }: { media: { name: string } }) => <Native.Text>{`thumb:${media.name}`}</Native.Text>,
    ProtectedImagePreview: ({ media }: { media: { name: string } }) => <Native.Text>{`preview:${media.name}`}</Native.Text>,
  }
})
jest.mock('expo-router', () => ({ useRouter: () => ({ dismissTo: (value: unknown) => mockDismissed.push(value) }) }))
jest.mock('../auth/LoginScreen', () => ({ __esModule: true, default: () => null }))
jest.mock('../groups/group-ui', () => {
  const Native = require('react-native')
  return {
    HeaderAction: ({ title, onPress }: { title: string, onPress?: () => void }) => <Native.Text onPress={onPress}>{title}</Native.Text>,
    ProductHint: ({ children }: { children: React.ReactNode }) => <Native.Text>{children}</Native.Text>,
  }
})
const mockTask = { busy: false, error: '', run: async (callback: (current: () => boolean) => unknown) => {
  await callback(() => true) 
} }
jest.mock('../shared/useTask', () => ({ useTask: () => mockTask }))
jest.mock('../ui/primitives', () => {
  const Native = require('react-native')
  return {
    ProductSegment: ({ options, onChange }: { options: { value: string, label: string }[], onChange: (value: string) => void }) =>
      <>{options.map(option => <Native.Text key={option.value} onPress={() => onChange(option.value)}>{option.label}</Native.Text>)}</>,
    ProductSheet: ({ items }: { items: { title: string, onPress: () => void }[] }) =>
      <>{items.map(item => <Native.Text key={item.title} onPress={item.onPress}>{item.title}</Native.Text>)}</>,
  }
})
jest.mock('../ui/ProductPage', () => {
  const Native = require('react-native')
  return {
    // `onEndReached` as a button: pressing it is scrolling near the end.
    ProductPage: ({ headerContent, children, onEndReached }: { headerContent: React.ReactNode, children: React.ReactNode, onEndReached?: () => void }) =>
      <Native.View>{headerContent}{children}{onEndReached && <Native.Text onPress={onEndReached}>end</Native.Text>}</Native.View>,
    ProductEmpty: ({ title }: { title: string }) => <Native.Text>{title}</Native.Text>,
  }
})
jest.mock('../ui/ProductListRow', () => {
  const Native = require('react-native')
  return { ProductListRow: ({ title, onPress }: { title: string, onPress: () => void }) => <Native.Text onPress={onPress}>{title}</Native.Text> }
})
jest.mock('../ui/ProductIcon', () => ({ ProductIcon: () => null }))

it('shows an encrypted chat\'s photos and files from its decrypted history, and opens them decrypted', async () => {
  await render(<ConversationAssetsScreen id='sg_group' />)
  // The photo shows as its decrypted thumbnail; the preview decrypts the original.
  expect(await screen.findByText('thumb:photo.png')).toBeTruthy()
  await fireEvent.press(screen.getByLabelText('图片操作'))
  await fireEvent.press(screen.getByText('预览图片'))
  expect(screen.getByText('preview:photo.png')).toBeTruthy()

  // A file opens decrypted, as in the chat; it has no address of its own to open.
  mockMenuOpen = () => screen.queryByText('打开文件') !== null
  await fireEvent.press(screen.getByText('文件'))
  await fireEvent.press(screen.getByText('a.pdf'))
  await fireEvent.press(screen.getByText('打开文件'))
  await waitFor(() => expect(mockOpened).toEqual([{ value: expect.objectContaining({ name: 'a.pdf' }), menuOpen: false }]))

  // 查看原消息 jumps to it in the chat.
  await fireEvent.press(screen.getByText('a.pdf'))
  await fireEvent.press(screen.getByText('查看原消息'))
  expect(mockDismissed).toEqual([{ pathname: '/chats/[id]', params: { id: 'sg_group', messageID: 'f' } }])
})

it('reads on past a page with only a link while the photos tab shows nothing', async () => {
  mockReads = 0
  mockPages = [
    { assets: [{ id: 'link:l', kind: 'link', messageID: 'l', sendTime: 3, title: 'https://example.com' }], done: false },
    { assets: [], done: false },
    { assets: [{ id: 'image:q', kind: 'image', messageID: 'q', sendTime: 1, title: 'older.png', media: media('image', 'older.png') }], done: false },
  ]
  await render(<ConversationAssetsScreen id='sg_group' />)
  expect(await screen.findByText('thumb:older.png')).toBeTruthy()
  expect(mockReads).toBe(3)
})

it('shows nothing but its spinner until the first page comes, so the first photos push nothing down', async () => {
  let give: (page: unknown) => void = () => {}
  mockPages = [new Promise(resolve => {
    give = resolve
  })]
  await render(<ConversationAssetsScreen id='sg_group' />)
  // Neither the spinner at the list's end nor an empty notice above the list still to come.
  expect(screen.queryByLabelText('正在加载…')).toBeNull()
  expect(screen.queryByText(/暂无/)).toBeNull()
  give({ assets: [{ id: 'image:r', kind: 'image', messageID: 'r', sendTime: 1, title: 'first.png', media: media('image', 'first.png') }], done: false })
  expect(await screen.findByText('thumb:first.png')).toBeTruthy()
  expect(screen.getByLabelText('正在加载…')).toBeTruthy()
})

it('reads more as the page nears its end, with no button, until the history is done', async () => {
  mockReads = 0
  mockPages = [
    { assets: [{ id: 'image:a', kind: 'image', messageID: 'a', sendTime: 2, title: 'a.png', media: media('image', 'a.png') }], done: false },
    { assets: [{ id: 'image:b', kind: 'image', messageID: 'b', sendTime: 1, title: 'b.png', media: media('image', 'b.png') }], done: true },
  ]
  await render(<ConversationAssetsScreen id='sg_group' />)
  expect(await screen.findByText('thumb:a.png')).toBeTruthy()
  expect(screen.queryByText('加载更早内容')).toBeNull()
  await fireEvent.press(screen.getByText('end'))
  expect(await screen.findByText('thumb:b.png')).toBeTruthy()
  expect(mockReads).toBe(2)
  // All read: nothing more to ask for, and no spinner left at the end.
  expect(screen.queryByText('end')).toBeNull()
  expect(screen.queryByLabelText('正在加载…')).toBeNull()
})

it('says there are none only once the whole history is read', async () => {
  // Six empty pages: the first read stops after five (AUTO_PAGES), the next one ends the history.
  mockPages = [...Array.from({ length: 5 }, () => ({ assets: [], done: false })), { assets: [], done: true }]
  await render(<ConversationAssetsScreen id='sg_group' />)
  const end = await screen.findByText('end')
  // Not while there is more to read.
  expect(screen.queryByText(/暂无/)).toBeNull()
  await fireEvent.press(end)
  expect(await screen.findByText('暂无图片')).toBeTruthy()
})
