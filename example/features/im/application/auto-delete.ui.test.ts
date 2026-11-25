import { beforeEach, expect, it, jest } from '@jest/globals'
import { startWithDefaultAutoDelete } from './auto-delete'

const mockFetchAccountProfile = jest.fn<(...args: unknown[]) => Promise<{ autoDelete: number }>>()
const mockSetConversationAutoDelete = jest.fn<(...args: unknown[]) => Promise<void>>()
const mockSendTextChecked = jest.fn<(...args: unknown[]) => Promise<void>>()
jest.mock('./account-profile', () => ({ fetchAccountProfile: (...args: unknown[]) => mockFetchAccountProfile(...args) }))
jest.mock('../infrastructure/openim/account-settings-api', () => ({
  setConversationAutoDelete: (...args: unknown[]) => mockSetConversationAutoDelete(...args),
}))
jest.mock('./store', () => ({ sendTextChecked: (...args: unknown[]) => mockSendTextChecked(...args) }))

const session = { userID: 'self', imToken: 'token' }

beforeEach(() => {
  mockFetchAccountProfile.mockReset()
  mockSetConversationAutoDelete.mockReset().mockResolvedValue(undefined)
  mockSendTextChecked.mockReset().mockResolvedValue(undefined)
})

it('gives a new chat the default once when two messages are sent before the first is through', async () => {
  let answer: (value: { autoDelete: number }) => void = () => {}
  mockFetchAccountProfile.mockReturnValue(new Promise(resolve => {
    answer = resolve
  }))
  const first = startWithDefaultAutoDelete(session, 'http://chat', { conversationID: 'si_a_b' })
  const second = startWithDefaultAutoDelete(session, 'http://chat', { conversationID: 'si_a_b' })
  answer({ autoDelete: 86400 })
  await Promise.all([first, second])
  expect(mockFetchAccountProfile).toHaveBeenCalledTimes(1)
  expect(mockSetConversationAutoDelete).toHaveBeenCalledTimes(1)
  expect(mockSetConversationAutoDelete).toHaveBeenCalledWith(session, 'http://chat', 'si_a_b', 86400)
  expect(mockSendTextChecked).toHaveBeenCalledTimes(1)
})

it('leaves a chat that already has a time, and gives another account its own default', async () => {
  mockFetchAccountProfile.mockResolvedValue({ autoDelete: 604800 })
  await startWithDefaultAutoDelete(session, 'http://chat', { conversationID: 'si_a_c', isMsgDestruct: true })
  expect(mockFetchAccountProfile).not.toHaveBeenCalled()
  await startWithDefaultAutoDelete({ userID: 'other', imToken: 'token' }, 'http://chat', { conversationID: 'si_a_b' })
  expect(mockSetConversationAutoDelete).toHaveBeenCalledWith({ userID: 'other', imToken: 'token' }, 'http://chat', 'si_a_b', 604800)
})
