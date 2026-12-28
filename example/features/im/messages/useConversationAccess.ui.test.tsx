import { beforeEach, expect, it, jest } from '@jest/globals'
import { act, renderHook, waitFor } from '@testing-library/react-native'
import { translatorFor } from '../i18n/translate'
import { errorMessage } from '../shared/error-message'
import { ProductError } from '../shared/product-error'
import { accessRefusal, useConversationAccess } from './useConversationAccess'

const zhT = translatorFor('zh')
const mockGroup = jest.fn<(...args: unknown[]) => Promise<unknown>>()
const mockMember = jest.fn<(...args: unknown[]) => Promise<unknown>>()
const mockBlacklist = jest.fn<() => Promise<unknown[]>>()
const mockPerson = jest.fn<(id: string) => Promise<unknown>>()
// Peers are friends unless a test says otherwise (the mock config resets implementations).
beforeEach(() => {
  mockPerson.mockImplementation(async (id: string) => ({ userID: id, isFriend: true }))
})
jest.mock('../application/directory', () => ({ groupDirectoryEvents: [], contactDirectoryEvents: [], subscribeDirectory: () => () => {}, directory: { group: (...args: unknown[]) => mockGroup(...args), member: (...args: unknown[]) => mockMember(...args) } }))
jest.mock('../application/profile', () => ({ profile: { blacklist: () => mockBlacklist(), person: (id: string) => mockPerson(id) } }))
const conversation = { conversationID: 'g', groupID: 'g', conversationType: 3, showName: 'Group', unreadCount: 0 }
it('uses real group mute permissions and accepts expired millisecond timestamps', async () => {
  mockGroup.mockResolvedValue({ status: 3, memberCount: 19 })
  mockMember.mockResolvedValue({ roleLevel: 20 })
  const view = await renderHook(() => useConversationAccess(conversation, 'self'))
  await waitFor(() => expect(zhT(view.result.current.notice || 'error.generic')).toBe('全员禁言中'))
  expect(view.result.current.count).toBe(19)
  mockMember.mockResolvedValue({ roleLevel: 60, muteEndTime: Date.now() - 10000 })
  await act(async () => view.result.current.refresh())
  expect(view.result.current.notice).toBe('')
})
it('does not let a superseded blacklist request overwrite current permissions', async () => {
  let first!: (value: unknown[]) => void
  mockBlacklist.mockImplementationOnce(() => new Promise(resolve => {
    first = resolve
  })).mockResolvedValueOnce([])
  const view = await renderHook(() => useConversationAccess({ ...conversation, groupID: undefined, userID: 'peer' }, 'self'))
  await act(async () => view.result.current.refresh())
  await act(async () => first([{ userID: 'peer' }]))
  expect(view.result.current.notice).toBe('')
})
it('shows only the current accounts own blacklist and exposes retryable failures', async () => {
  mockBlacklist.mockResolvedValueOnce([{ userID: 'peer' }]).mockRejectedValueOnce(new Error('权限同步失败'))
  const view = await renderHook(() => useConversationAccess({ ...conversation, groupID: undefined, userID: 'peer' }, 'self'))
  await waitFor(() => expect(zhT(view.result.current.notice || 'error.generic')).toBe('已加入黑名单，无法发送消息'))
  await act(async () => view.result.current.refresh())
  expect(errorMessage(view.result.current.error, zhT)).toBe('操作失败，请稍后重试')
  expect(zhT(view.result.current.notice || 'error.generic')).toBe('已加入黑名单，无法发送消息')
})

it('blocks sending when the group has been dissolved even if self membership remains', async () => {
  mockGroup.mockResolvedValue({ status: 2, memberCount: 0 })
  mockMember.mockResolvedValue({ roleLevel: 60 })
  const view = await renderHook(() => useConversationAccess(conversation, 'self'))
  await waitFor(() => expect(zhT(view.result.current.notice || 'error.generic')).toBe('群聊已解散，无法发送消息'))
})
it('blocks sending when the current user is no longer a group member', async () => {
  mockGroup.mockResolvedValue({ status: 0, memberCount: 5 })
  mockMember.mockResolvedValue(undefined)
  const view = await renderHook(() => useConversationAccess(conversation, 'self'))
  await waitFor(() => expect(zhT(view.result.current.notice || 'error.generic')).toBe('你已不在群聊中，无法发送消息'))
})
it('keeps sending blocked while permissions are still synchronizing', async () => {
  mockGroup.mockImplementation(() => new Promise(() => {}))
  mockMember.mockImplementation(() => new Promise(() => {}))
  const view = await renderHook(() => useConversationAccess(conversation, 'self'))
  expect(zhT(view.result.current.notice || 'error.generic')).toBe('正在同步会话权限…')
})
it('hides SDK diagnostics and keeps sending blocked after a permission failure until retry succeeds', async () => {
  mockGroup.mockRejectedValueOnce(new Error('rpc error: code = Internal desc = /workspace/private.go:20'))
    .mockResolvedValueOnce({ status: 0, memberCount: 5 })
  mockMember.mockResolvedValue({ roleLevel: 60 })
  const view = await renderHook(() => useConversationAccess(conversation, 'self'))
  await waitFor(() => expect(errorMessage(view.result.current.error, zhT)).toBe('操作失败，请稍后重试'))
  expect(view.result.current.notice).not.toBe('')
  await act(async () => view.result.current.refresh())
  expect(view.result.current.notice).toBe('')
  expect(view.result.current.error).toBe('')
})

it('keeps sending open when a re-check of access confirmed before fails', async () => {
  mockGroup.mockResolvedValueOnce({ status: 0, memberCount: 5 })
    .mockRejectedValueOnce(new Error('rpc error: code = Internal desc = /workspace/private.go:20'))
    .mockResolvedValueOnce({ status: 3, memberCount: 5 })
  mockMember.mockResolvedValue({ roleLevel: 20 })
  const view = await renderHook(() => useConversationAccess(conversation, 'self'))
  await waitFor(() => expect(view.result.current.notice).toBe(''))
  await act(async () => view.result.current.refresh())
  expect(view.result.current.notice).toBe('')
  expect(view.result.current.error).toBe('')
  expect(view.result.current.count).toBe(5)
  // A re-check that works still says what changed.
  await act(async () => view.result.current.refresh())
  expect(zhT(view.result.current.notice || 'error.generic')).toBe('全员禁言中')
})

it('blocks sending for a group unavailable state', async () => {
  mockGroup.mockResolvedValue({ status: 1, memberCount: 5 })
  mockMember.mockResolvedValue({ roleLevel: 60 })
  const view = await renderHook(() => useConversationAccess(conversation, 'self'))
  await waitFor(() => expect(zhT(view.result.current.notice || 'error.generic')).toBe('群聊当前不可用，无法发送消息'))
})

it('says an access that offline could not be confirmed as the connection, and a refusal as it is', () => {
  const zh = translatorFor('zh')
  const said = (...args: Parameters<typeof accessRefusal>) => errorMessage(accessRefusal(...args), zh)
  expect(said('access.unconfirmed', new ProductError('error.generic'), true)).toBe(zh('status.offline'))
  expect(said('access.syncing', '', true)).toBe(zh('status.offline'))
  expect(said('', new ProductError('error.generic'), true)).toBe(zh('status.offline'))
  expect(said('access.youMuted', '', true)).toBe(zh('access.youMuted'))
  // Online, a retry can work: said as it is.
  expect(said('access.unconfirmed', '', false)).toBe(zh('access.unconfirmed'))
})

it('a single chat with someone who is not a friend cannot send, saying so; a friend or oneself can', async () => {
  mockBlacklist.mockResolvedValue([])
  mockPerson.mockResolvedValueOnce({ userID: 'peer', isFriend: false })
  const view = await renderHook(() => useConversationAccess({ ...conversation, groupID: undefined, userID: 'peer' }, 'self'))
  await waitFor(() => expect(zhT(view.result.current.notice || 'error.generic')).toBe('你们还不是好友，请先添加对方为好友'))
  expect(view.result.current.friend).toBe(false)
  mockPerson.mockResolvedValueOnce({ userID: 'peer', isFriend: true })
  await act(async () => view.result.current.refresh())
  expect(view.result.current.notice).toBe('')
  expect(view.result.current.friend).toBe(true)
  // 收藏夹, the chat with oneself: no friend lookup, open.
  mockPerson.mockClear()
  const saved = await renderHook(() => useConversationAccess({ ...conversation, groupID: undefined, userID: 'self' }, 'self'))
  await waitFor(() => expect(saved.result.current.friend).toBe(true))
  expect(saved.result.current.notice).toBe('')
  expect(mockPerson).not.toHaveBeenCalled()
  // Blocked by this user is said first.
  mockBlacklist.mockResolvedValueOnce([{ userID: 'peer' }])
  mockPerson.mockResolvedValueOnce({ userID: 'peer', isFriend: false })
  const blocked = await renderHook(() => useConversationAccess({ ...conversation, groupID: undefined, userID: 'peer' }, 'self'))
  await waitFor(() => expect(zhT(blocked.result.current.notice || 'error.generic')).toBe('已加入黑名单，无法发送消息'))
})
