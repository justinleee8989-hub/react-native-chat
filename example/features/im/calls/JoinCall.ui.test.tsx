import React from 'react'
import * as ReactNative from 'react-native'
import { afterEach, beforeEach, expect, it, jest } from '@jest/globals'
import { act, render } from '@testing-library/react-native'
import { callAuthority } from './authority-api'
import { JoinCall } from './CallControls'
import { formatCallInvitation, parseCallInvitation } from './invitation'

// Those watching a room for the server's word that it changed (calls.watchRoom).
const mockWatchers = new Map<string, Set<() => void>>()
jest.mock('../application/store', () => ({
  calls: {
    join: jest.fn(),
    watchRoom: (room: string, fn: () => void) => {
      const watchers = mockWatchers.get(room) ?? new Set()
      watchers.add(fn)
      mockWatchers.set(room, watchers)
      return () => watchers.delete(fn)
    },
  },
  sendTextChecked: jest.fn(),
  useOpenIM: () => mockState,
}))
const mockState = { session: { userID: 'me', imToken: 'token' }, config: { chat: 'https://chat.test' } }
jest.mock('./authority-api', () => ({ callAuthority: jest.fn() }))
// The device's storage: kept across a restart of the app (`jest.isolateModules`).
const mockDevice = new Map<string, string>()
jest.mock('../infrastructure/storage/storage', () => ({
  storage: {
    getItem: async (key: string) => mockDevice.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      mockDevice.set(key, value) 
    },
  },
}))
jest.mock('expo-crypto', () => ({ randomUUID: () => '00000000-0000-4000-8000-000000000002' }))
jest.mock('../shared/shared', () => ({ Action: () => null }))
jest.mock('../groups/group-ui', () => ({ ProductHint: () => null }))
jest.mock('../ui/ProductIcon', () => ({ ProductIcon: () => null }))
jest.mock('../ui/theme', () => ({ useProductTheme: () => ({}) }))
jest.mock('./CallMessage', () => ({ CallMessageAction: ({ children }: { children: React.ReactNode }) => children }))

let rooms = 0
// Each test its own room: what a room's checks found is kept for the whole run.
const invitation = () => formatCallInvitation({ room: `imcall-00000000-0000-4000-8000-${String(++rooms).padStart(12, '0')}`, expires: Date.now() + 900_000 })
const answer = (status: string) => jest.mocked(callAuthority).mockResolvedValue([{ status, expires: Date.now() + 900_000 }] as never)
const ENDED = '通话已结束'

beforeEach(() => {
  jest.useFakeTimers()
  jest.mocked(callAuthority).mockReset()
})
afterEach(() => {
  jest.useRealTimers()
})

it('asks no more about a call that is over, and shows it again at once', async () => {
  answer('ended')
  const text = invitation()
  const view = await render(<JoinCall text={text} />)
  await act(async () => {})
  expect(view.getByText(ENDED)).toBeTruthy()
  await act(async () => {
    await jest.advanceTimersByTimeAsync(30_000) 
  })
  expect(callAuthority).toHaveBeenCalledTimes(1)
  // The chat opened again: the card says how the call ended from its first frame, asking nothing.
  await view.unmount()
  const again = await render(<JoinCall text={text} />)
  expect(again.getByText(ENDED)).toBeTruthy()
  expect(again.queryByText('检查通话状态')).toBeNull()
  await act(async () => {
    await jest.advanceTimersByTimeAsync(30_000) 
  })
  expect(callAuthority).toHaveBeenCalledTimes(1)
})

it('keeps checking a call that can be joined, from what it last found', async () => {
  answer('accepted')
  const text = invitation()
  const view = await render(<JoinCall text={text} />)
  await act(async () => {})
  expect(view.getByText('加入通话')).toBeTruthy()
  await act(async () => {
    await jest.advanceTimersByTimeAsync(10_000) 
  })
  expect(callAuthority).toHaveBeenCalledTimes(2)
  await view.unmount()
  // Shown again while its check is still out: it says what the last one found.
  let end: (value: never) => void = () => {}
  jest.mocked(callAuthority).mockReturnValueOnce(new Promise(resolve => {
    end = resolve 
  }))
  const again = await render(<JoinCall text={text} />)
  expect(again.getByText('加入通话')).toBeTruthy()
  // The call ended meanwhile: the check says so, and is the last.
  await act(async () => end([{ status: 'ended', expires: Date.now() + 900_000 }] as never))
  expect(again.getByText(ENDED)).toBeTruthy()
  await act(async () => {
    await jest.advanceTimersByTimeAsync(30_000) 
  })
  expect(callAuthority).toHaveBeenCalledTimes(3)
})

it('asks again at once when the server says the call changed, and says it ended', async () => {
  answer('accepted')
  const text = invitation()
  const room = parseCallInvitation(text)!.room
  const view = await render(<JoinCall text={text} />)
  await act(async () => {})
  expect(view.getByText('加入通话')).toBeTruthy()
  answer('ended')
  await act(async () => mockWatchers.get(room)?.forEach(fn => fn()))
  expect(view.getByText(ENDED)).toBeTruthy()
  expect(callAuthority).toHaveBeenCalledTimes(2)
  // Over: no more checks, and nothing watched once the card has gone.
  await act(async () => {
    await jest.advanceTimersByTimeAsync(30_000)
  })
  expect(callAuthority).toHaveBeenCalledTimes(2)
  await view.unmount()
  expect(mockWatchers.get(room)?.size ?? 0).toBe(0)
})

it('keeps checking after a failed check', async () => {
  jest.mocked(callAuthority).mockRejectedValueOnce(new Error('offline'))
  answer('accepted')
  const view = await render(<JoinCall text={invitation()} />)
  await act(async () => {})
  expect(view.queryByText('加入通话')).toBeNull()
  await act(async () => {
    await jest.advanceTimersByTimeAsync(10_000) 
  })
  expect(view.getByText('加入通话')).toBeTruthy()
})

it('asks nothing after a restart about a call it found over', async () => {
  answer('ended')
  const text = invitation()
  const view = await render(<JoinCall text={text} />)
  await act(async () => {})
  expect(view.getByText(ENDED)).toBeTruthy()
  // Written to the device a moment later, several cards at once.
  await act(async () => {
    await jest.advanceTimersByTimeAsync(1000) 
  })
  await view.unmount()
  expect(callAuthority).toHaveBeenCalledTimes(1)
  // The app started again: nothing in memory, the device still has it.
  let Restarted: typeof JoinCall = JoinCall
  jest.isolateModules(() => {
    // The same React renders it: only the app's own modules start again.
    jest.doMock('react', () => React)
    jest.doMock('react-native', () => ReactNative)
    Restarted = (require('./CallControls') as typeof import('./CallControls')).JoinCall
  })
  expect(Restarted).not.toBe(JoinCall)
  const again = await render(<Restarted text={text} />)
  await act(async () => {})
  expect(again.getByText(ENDED)).toBeTruthy()
  await act(async () => {
    await jest.advanceTimersByTimeAsync(30_000) 
  })
  expect(callAuthority).toHaveBeenCalledTimes(1)
})

it('takes a call the server has forgotten (CallEnded) as over, and asks no more', async () => {
  jest.mocked(callAuthority).mockRejectedValue(Object.assign(new Error('CallEnded'), { errCode: 20204 }))
  const view = await render(<JoinCall text={invitation()} />)
  await act(async () => {})
  expect(view.getByText(ENDED)).toBeTruthy()
  await act(async () => {
    await jest.advanceTimersByTimeAsync(30_000)
  })
  expect(callAuthority).toHaveBeenCalledTimes(1)
})

it('keeps what it found when a later check fails', async () => {
  answer('accepted')
  const view = await render(<JoinCall text={invitation()} />)
  await act(async () => {})
  expect(view.getByText('加入通话')).toBeTruthy()
  jest.mocked(callAuthority).mockRejectedValueOnce(new Error('fetch failed: offline'))
  await act(async () => {
    await jest.advanceTimersByTimeAsync(10_000)
  })
  expect(callAuthority).toHaveBeenCalledTimes(2)
  expect(view.getByText('加入通话')).toBeTruthy()
  expect(view.queryByText('连接暂时失败，请检查网络后重试')).toBeNull()
})

it('says 通话已结束 for an ending an earlier version kept as 不要重发旧邀请', async () => {
  const text = invitation()
  const room = text.match(/imcall-[a-f0-9-]{36}/)?.[0] ?? ''
  mockDevice.set('openim-kept-v1:call-invitations-ended:me', JSON.stringify([[room, 'call.endedDontResend']]))
  let Restarted: typeof JoinCall = JoinCall
  jest.isolateModules(() => {
    jest.doMock('react', () => React)
    jest.doMock('react-native', () => ReactNative)
    Restarted = (require('./CallControls') as typeof import('./CallControls')).JoinCall
  })
  const view = await render(<Restarted text={text} />)
  await act(async () => {})
  expect(view.getByText(ENDED)).toBeTruthy()
  expect(callAuthority).not.toHaveBeenCalled()
})
