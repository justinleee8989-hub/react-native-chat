import { beforeEach, expect, it, jest } from '@jest/globals'
import { act, renderHook } from '@testing-library/react-native'
import { useParticipantNames } from './useParticipantNames'

const mockMember = jest.fn<(groupID: string, userID: string) => Promise<unknown>>()
const mockUsers = jest.fn<(userID: string) => Promise<unknown[]>>()
beforeEach(() => {
  mockMember.mockImplementation(async (_groupID, userID) => userID === 'u2' ? { userID, nickname: '小林' } : undefined)
  mockUsers.mockImplementation(async userID => userID === 'u3' ? [{ userID, nickname: 'nox1', remark: '老王' }] : [])
})
jest.mock('../../application/directory', () => ({ directory: { member: (...args: [string, string]) => mockMember(...args), users: (id: string) => mockUsers(id) } }))

it('names each person in a group call as the group and the contacts know them, not by user ID', async () => {
  const { result } = await renderHook(() => useParticipantNames(['u1', 'u2', 'u3', 'u4'], 'g1', { u1: '我自己' }))
  await act(async () => {})
  expect(result.current('u1')).toBe('我自己')
  expect(result.current('u2')).toBe('小林')
  expect(result.current('u3')).toBe('老王')
  // Nobody knows them: the ID is all there is.
  expect(result.current('u4')).toBe('u4')
  expect(mockMember).not.toHaveBeenCalledWith('g1', 'u1')
})

it('a one-to-one call asks only for whom it does not know', async () => {
  const { result } = await renderHook(() => useParticipantNames(['peer', 'u3'], undefined, { peer: 'nox' }))
  await act(async () => {})
  expect(result.current('peer')).toBe('nox')
  expect(result.current('u3')).toBe('老王')
  expect(mockUsers).toHaveBeenCalledTimes(1)
})
