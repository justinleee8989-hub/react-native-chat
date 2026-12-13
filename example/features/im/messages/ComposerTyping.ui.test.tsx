import { act } from 'react'
import { expect, it, jest } from '@jest/globals'
import { renderHook } from '@testing-library/react-native'
import { useComposerEnhancements } from './ComposerEnhancements'

type Status = { conversationID: string, userID: string, platformIDs?: number[] }
let listener: ((status: Status) => void) | undefined
jest.mock('../infrastructure/openim/composer-client', () => ({
  changeInputState: async () => {},
  clearDeliveredDraft: async () => {},
  createAtMessage: async () => ({}),
  listGroupMembers: async () => [],
  readDraft: async () => '',
  readDraftMentions: async () => [],
  subscribeInputStatus: (next: (status: Status) => void) => {
    listener = next
    return () => {}
  },
  writeDraft: async () => {},
  writeDraftMentions: async () => {},
}))
jest.mock('../infrastructure/openim/composer-storage', () => ({ getDraftStorageScope: () => 'scope' }))
jest.mock('../application/store', () => ({ reportError: () => {} }))

const conversation = { conversationID: 'si_me_bob', conversationType: 1, userID: 'bob', showName: 'Bob', unreadCount: 0 }

it('keeps the dots after the sender stops typing until their message comes in, or for two seconds', async () => {
  jest.useFakeTimers()
  try {
    type Props = { latestIncoming?: { id: string, from: string } }
    const { result, rerender } = await renderHook(
      (props: Props) => useComposerEnhancements({ userID: 'me', conversation, latestIncoming: props.latestIncoming }),
      { initialProps: { latestIncoming: { id: 'old', from: 'bob' } } as Props }
    )
    const typing = () => result.current.typingUsers.map(user => user._id)
    await act(async () => listener!({ conversationID: 'si_me_bob', userID: 'bob', platformIDs: [1] }))
    expect(typing()).toEqual(['bob'])
    await act(async () => listener!({ conversationID: 'si_me_bob', userID: 'bob', platformIDs: [] }))
    // Stopped as Bob sent: still typing until the message is here.
    expect(typing()).toEqual(['bob'])
    await rerender({ latestIncoming: { id: 'new', from: 'bob' } })
    expect(typing()).toEqual([])

    // No message after stopping: the dots go after the grace time.
    await act(async () => listener!({ conversationID: 'si_me_bob', userID: 'bob', platformIDs: [1] }))
    expect(typing()).toEqual(['bob'])
    await act(async () => listener!({ conversationID: 'si_me_bob', userID: 'bob', platformIDs: [] }))
    expect(typing()).toEqual(['bob'])
    await act(async () => {
      jest.advanceTimersByTime(2100) 
    })
    expect(typing()).toEqual([])
  } finally {
    jest.useRealTimers()
  }
})
