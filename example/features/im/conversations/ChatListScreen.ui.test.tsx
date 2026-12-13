import React from 'react'
import { Pressable as MockPressable, Text as MockText, TextInput as MockTextInput, View as MockView } from 'react-native'
import { expect, it, jest } from '@jest/globals'
import { fireEvent, render } from '@testing-library/react-native'
import { ProductError } from '../shared/product-error'
import ChatListScreen from './ChatListScreen'

const mockPin = jest.fn<(...args: unknown[]) => Promise<void>>(async () => {})
const mockArchive = jest.fn<(...args: unknown[]) => Promise<void>>(async () => {})
const mockRemove = jest.fn<(...args: unknown[]) => Promise<void>>(async () => {})
const mockPush = jest.fn()
const mockHistory = jest.fn()
const mockConversations = [{ conversationID: 'one', conversationType: 1, showName: 'Alice', unreadCount: 0 }, { conversationID: 'two', conversationType: 1, showName: 'Bob', unreadCount: 0 }]
jest.mock('../navigation/entry-performance', () => ({ traceChatEntry: jest.fn() }))
jest.mock('../shared/diagnostics', () => ({ diagnosticsEnabled: true, diagnostic: jest.fn() }))
const mockStartupLayout = jest.fn()
const mockStartupPress = jest.fn()
jest.mock('../navigation/startup-diagnostics', () => ({ startupDiagnostics: { homeLayout: (...args: unknown[]) => mockStartupLayout(...args), press: (...args: unknown[]) => mockStartupPress(...args) } }))
const mockReady = jest.fn()
let mockListProps: any
let mockBusy = false
let mockLoaded = true
let mockError = ''
let mockSyncError: unknown = ''
jest.mock('../navigation/StartupReadiness', () => ({ sessionKey: (session: { userID: string, imToken: string } | undefined) => session ? `${session.userID}:${session.imToken}` : '', useStartupReadiness: () => ({ markReady: mockReady }) }))
let mockStatus = '已连接'
jest.mock('../application/store', () => ({ prefetchConversationHistory: (id: string) => mockHistory(id), useOpenIM: () => ({ session: { userID: 'me', imToken: 'token' }, conversations: mockConversations, messages: { one: [{ clientMsgID: 'old', contentType: 101, textElem: { content: 'older unique text' } }] }, busy: mockBusy, conversationsLoaded: mockLoaded, error: mockError, syncError: mockSyncError, status: mockStatus }), setPinned: (...args: unknown[]) => mockPin(...args as []), setArchived: (...args: unknown[]) => mockArchive(...args as []), removeConversations: (...args: unknown[]) => mockRemove(...args as []), setMuted: jest.fn(), refresh: jest.fn(), reportError: jest.fn(), reportSyncError: jest.fn() }))
let mockPathname = '/chats/one'
jest.mock('expo-router', () => ({ usePathname: () => mockPathname, useFocusEffect: () => {}, useNavigationContainerRef: () => ({ isReady: () => false }), useRouter: () => ({ push: mockPush, prefetch: (href: string) => {
  const { notifyChatEntryReady } = require('../navigation/chat-entry'); notifyChatEntryReady('me:token', decodeURIComponent(href.split('/').at(-1) || ''))
} }) }))
jest.mock('../ui/preferences', () => ({ useLanguageChoice: () => 'auto', useProductScheme: () => 'light', useProductLayout: () => ({ desktop: false }) }))
jest.mock('../ui/theme', () => ({ useProductTheme: () => ({}) }))
jest.mock('../ui/ProductChatTheme', () => ({ useProductChatTheme: () => ({}) }))
jest.mock('../ui/ProductIcon', () => ({ ProductIcon: () => null }))
jest.mock('../calls/invitation', () => ({ parseCallInvitation: () => null }))
jest.mock('../ui/primitives', () => ({
  ProductHeader: ({ title, right }: { title: string, right: React.ReactNode }) => <MockView><MockText>{title}</MockText>{right}</MockView>,
  ProductSearch: (props: any) => <MockTextInput accessibilityLabel='搜索' {...props} />,
  ProductSheet: ({ children, items }: any) => <MockView>{children}{items?.map((item: any) => <MockPressable key={item.title} onPress={item.onPress}><MockText>{item.title}</MockText></MockPressable>)}</MockView>,
  ProductRow: ({ title, onPress }: { title: string, onPress: () => void }) => <MockPressable onPress={onPress}><MockText>{title}</MockText></MockPressable>,
}))
jest.mock('./ProductChatRow', () => ({ ProductChatRow: ({ chat, testID, active, onPress, onMenu, onArchive, onDelete }: { chat: { title: string }, testID?: string, active: boolean, onPress: () => void, onMenu: () => void, onArchive: () => void, onDelete: () => void }) => <MockView>{active && <MockText>active {chat.title}</MockText>}<MockPressable testID={testID} onPress={onPress} onLongPress={onMenu}><MockText>{chat.title}</MockText></MockPressable><MockPressable onPress={onArchive}><MockText>swipe archive {chat.title}</MockText></MockPressable><MockPressable onPress={onDelete}><MockText>swipe delete {chat.title}</MockText></MockPressable></MockView> }))
jest.mock('@kesha-antonov/react-native-chat', () => ({ ChatList: (props: any) => {
  mockListProps = props
  const { chats, renderChat } = props
  return <MockView>{chats.map((chat: any) => <MockView key={chat.id}>{renderChat({ chat })}</MockView>)}</MockView>
} }))
jest.mock('../shared/shared', () => ({ Confirm: ({ onConfirm, onCancel }: { onConfirm: () => void, onCancel: () => void }) => <MockView><MockPressable onPress={onConfirm}><MockText>确认删除</MockText></MockPressable><MockPressable onPress={onCancel}><MockText>取消删除</MockText></MockPressable></MockView> }))

it('says a lost connection in the title, in place of 消息', async () => {
  mockStatus = 'offline'
  const view = await render(<ChatListScreen autoRefresh={false} />)
  try {
    expect(view.getByText('未连接')).toBeTruthy()
    expect(view.queryByText('消息')).toBeNull()
  } finally {
    mockStatus = '已连接'
  }
})
it('says a failure of its background work', async () => {
  mockSyncError = new ProductError('sync.chatsFailed')
  try {
    const view = await render(<ChatListScreen autoRefresh={false} />)
    expect(view.getByText(new ProductError('sync.chatsFailed').message)).toBeTruthy()
  } finally {
    mockSyncError = ''
  }
})
it('hides the connection status when connected', async () => {
  mockStatus = '已连接'
  const view = await render(<ChatListScreen autoRefresh={false} />)
  expect(view.queryByText('已连接')).toBeNull()
})

it('runs batch pin using real conversation IDs after menu selection', async () => {
  const view = await render(<ChatListScreen autoRefresh={false} />)
  await fireEvent(view.getByText('Alice'), 'longPress')
  await fireEvent.press(view.getByText('多选'))
  await fireEvent.press(view.getByText('Bob'))
  await fireEvent.press(view.getByText('置顶'))
  expect(mockPin).toHaveBeenCalledWith(['one', 'two'], true)
})
it('requires confirmation before removal, from the menu and from the swipe', async () => {
  const view = await render(<ChatListScreen autoRefresh={false} />)
  await fireEvent(view.getByText('Alice'), 'longPress')
  await fireEvent.press(view.getByText('删除会话'))
  expect(mockRemove).not.toHaveBeenCalled()
  await fireEvent.press(view.getByText('确认删除'))
  expect(mockRemove).toHaveBeenCalledWith(['one'])
  await fireEvent.press(view.getByText('swipe delete Bob'))
  expect(mockRemove).toHaveBeenCalledTimes(1)
  await fireEvent.press(view.getByText('确认删除'))
  expect(mockRemove).toHaveBeenLastCalledWith(['two'])
})
it('archives from the swipe', async () => {
  const view = await render(<ChatListScreen autoRefresh={false} />)
  await fireEvent.press(view.getByText('swipe archive Bob'))
  expect(mockArchive).toHaveBeenCalledWith(['two'], true)
})
it('compose menu retains real secondary destinations', async () => {
  const view = await render(<ChatListScreen autoRefresh={false} />)
  await fireEvent.press(view.getByLabelText('新建'))
  await fireEvent.press(view.getByText('创建群聊'))
  expect(mockPush).toHaveBeenCalledWith('/chats/groups/create')
})

it('searches loaded older message text and excludes unmatched conversations', async () => {
  const view = await render(<ChatListScreen autoRefresh={false} />)
  await fireEvent.changeText(view.getByLabelText('搜索'), 'older unique')
  expect(view.getByText('Alice')).toBeTruthy()
  expect(view.queryByText('Bob')).toBeNull()
})


it('uses cached history without refreshing the store before navigation', async () => {
  const view = await render(<ChatListScreen autoRefresh={false} />)
  await fireEvent.press(view.getByText('Alice'))
  expect(mockHistory).not.toHaveBeenCalled()
  expect(mockPush).toHaveBeenCalledWith('/chats/one')
})

it('keeps background sync out of pull-to-refresh and reports only prepared content', async () => {
  mockBusy = true
  const saved = mockConversations.splice(0)
  mockLoaded = false
  try {
    const view = await render(<ChatListScreen autoRefresh={false} />)
    expect(mockListProps.listProps.refreshing).toBe(false)
    mockListProps.listProps.onContentSizeChange(390, 100)
    expect(mockReady).not.toHaveBeenCalled()
    mockLoaded = true
    await view.rerender(<ChatListScreen autoRefresh={false} />)
    mockListProps.listProps.onContentSizeChange(390, 100)
    expect(mockReady).toHaveBeenCalledWith({ userID: 'me', imToken: 'token' })
  } finally {
    mockConversations.push(...saved)
    mockLoaded = true
    mockBusy = false
  }
})
it('accepts laid-out cached rows before background synchronization finishes', async () => {
  mockBusy = true
  mockLoaded = false
  try {
    await render(<ChatListScreen autoRefresh={false} />)
    expect(mockListProps.isLoading).toBe(false)
    mockListProps.listProps.onContentSizeChange(390, 160)
    expect(mockReady).toHaveBeenCalled()
  } finally {
    mockBusy = false
    mockLoaded = true
  }
})


it('reports healthy home content layout and the actual chat press to startup diagnostics', async () => {
  const view = await render(<ChatListScreen autoRefresh={false} />)
  mockListProps.listProps.onContentSizeChange(100, 100)
  expect(mockStartupLayout).toHaveBeenCalledWith('me:token', true)
  expect(view.getByTestId('xim-startup-list')).toBeTruthy()
  expect(view.getAllByTestId('xim-startup-first-chat')).toHaveLength(1)
  await fireEvent.press(view.getByText('Alice'))
  expect(mockStartupPress).toHaveBeenCalledWith('me:token', 'one', true)
})

it('does not qualify a failed list as healthy startup evidence even when cached rows exist', async () => {
  mockSyncError = new ProductError('sync.chatsFailed')
  try {
    const view = await render(<ChatListScreen autoRefresh={false} />)
    mockListProps.listProps.onContentSizeChange(100, 100)
    expect(mockStartupLayout).toHaveBeenCalledWith('me:token', false)
    expect(view.queryByTestId('xim-startup-first-chat')).toBeNull()
    expect(view.queryByTestId('xim-startup-list')).toBeNull()
    await fireEvent.press(view.getByText('Alice'))
    expect(mockStartupPress).toHaveBeenCalledWith('me:token', 'one', false)
  } finally {
    mockSyncError = ''
  }
})

it('does not count filtered chat results as the startup home list', async () => {
  const view = await render(<ChatListScreen autoRefresh={false} />)
  await fireEvent.changeText(view.getByLabelText('搜索'), 'Alice')
  mockListProps.listProps.onContentSizeChange(100, 100)
  expect(mockStartupLayout).toHaveBeenCalledWith('me:token', false)
  expect(view.queryByTestId('xim-startup-first-chat')).toBeNull()
  await fireEvent.press(view.getByText('Alice'))
  expect(mockStartupPress).toHaveBeenCalledWith('me:token', 'one', false)
})

it('does not let the archive layout claim startup home readiness', async () => {
  await render(<ChatListScreen autoRefresh={false} archived />)
  mockListProps.listProps.onContentSizeChange(100, 100)
  expect(mockStartupLayout).not.toHaveBeenCalled()
})

it('keeps a tapped chat marked until its page opens, and no longer once back on the list', async () => {
  mockPathname = '/chats'
  try {
    const view = await render(<ChatListScreen autoRefresh={false} />)
    expect(view.queryByText('active Bob')).toBeNull()
    await fireEvent.press(view.getByText('Bob'))
    expect(view.getByText('active Bob')).toBeTruthy()
    // The page opened: the route marks it.
    mockPathname = '/chats/two'
    await view.rerender(<ChatListScreen autoRefresh={false} />)
    expect(view.getByText('active Bob')).toBeTruthy()
    // Back on the list at once: no mark left from the tap.
    mockPathname = '/chats'
    await view.rerender(<ChatListScreen autoRefresh={false} />)
    expect(view.queryByText('active Bob')).toBeNull()
  } finally {
    mockPathname = '/chats/one'
  }
})
