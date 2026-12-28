import React from 'react'
import { AppState } from 'react-native'
import { beforeEach, expect, it, jest } from '@jest/globals'
import { act, render } from '@testing-library/react-native'
import EncryptionPairingReceive from './EncryptionPairingReceive'

jest.mock('expo-router', () => ({ useFocusEffect: (effect: () => (() => void) | undefined) => require('react').useEffect(effect, [effect]) }))
const mockKeepAwake: { activated: (string | undefined)[], deactivated: (string | undefined)[] } = { activated: [], deactivated: [] }
jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: async (tag?: string) => {
    mockKeepAwake.activated.push(tag)
  },
  deactivateKeepAwake: async (tag?: string) => {
    mockKeepAwake.deactivated.push(tag)
  },
}))
const mockCancels = new Set<() => void>()
jest.mock('../application/store', () => ({
  captureDeviceApproval: () => () => true,
  captureOpenIMSession: () => () => true,
  onDeviceApprovalCancel: (leave: () => void) => {
    mockCancels.add(leave)
    return () => mockCancels.delete(leave)
  },
}))
const mockReceivers: { dispose: jest.Mock }[] = []
jest.mock('../infrastructure/openim/client', () => ({
  client: { on: () => () => {} },
  getEncryptionSession: async () => ({
    pairingReceiver: ({ onCode }: { onCode: (qr: string) => void }) => {
      const receiver = { dispose: jest.fn() }
      mockReceivers.push(receiver)
      onCode('xim-pair:' + mockReceivers.length)
      return receiver
    },
  }),
}))
jest.mock('./PairingCodePanel', () => {
  const { Text } = require('react-native')
  return { PairingCodePanel: ({ qr }: { qr: string }) => <Text>{qr || 'waiting'}</Text> }
})

const session = { userID: 'alice', imToken: '', chatToken: 'chat-fixture' }
let changed: (state: string) => void
let appState = 'active'

beforeEach(() => {
  mockReceivers.length = 0
  mockKeepAwake.activated.length = 0
  mockKeepAwake.deactivated.length = 0
  appState = 'active'
  Object.defineProperty(AppState, 'currentState', { configurable: true, get: () => appState })
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, listener: (state: string) => void) => {
    changed = state => {
      appState = state
      listener(state)
    }
    return { remove: () => {} }
  }) as typeof AppState.addEventListener)
})

it('keeps the request under a system sheet and starts a new one after the background', async () => {
  const view = await render(<EncryptionPairingReceive session={session} chatURL='https://chat.test' onComplete={() => {}} />)
  await act(async () => {})
  expect(view.getByText('xim-pair:1')).toBeTruthy()
  // A system sheet (save password, Control Center) leaves it: a check code on screen stays.
  await act(async () => changed('inactive'))
  await act(async () => changed('active'))
  expect(mockReceivers[0].dispose).not.toHaveBeenCalled()
  expect(view.getByText('xim-pair:1')).toBeTruthy()
  await act(async () => changed('background'))
  expect(mockReceivers[0].dispose).toHaveBeenCalled()
  expect(view.getByText('waiting')).toBeTruthy()
  await act(async () => changed('active'))
  expect(view.getByText('xim-pair:2')).toBeTruthy()
  expect(mockReceivers).toHaveLength(2)
})

it('waits for the app to come back from the background before it starts a request', async () => {
  appState = 'background'
  const view = await render(<EncryptionPairingReceive session={session} chatURL='https://chat.test' onComplete={() => {}} />)
  await act(async () => {})
  expect(mockReceivers).toHaveLength(0)
  expect(view.getByText('waiting')).toBeTruthy()
  await act(async () => changed('active'))
  expect(view.getByText('xim-pair:1')).toBeTruthy()
})

it('keeps the screen on while the page is open, across refreshed requests, and lets it sleep after', async () => {
  const view = await render(<EncryptionPairingReceive session={session} chatURL='https://chat.test' onComplete={() => {}} />)
  await act(async () => {})
  expect(mockKeepAwake.activated).toHaveLength(1)
  const tag = mockKeepAwake.activated[0]
  await act(async () => changed('background'))
  await act(async () => changed('active'))
  // A new request is the same page: the screen stays on without asking again.
  expect(mockReceivers).toHaveLength(2)
  expect(mockKeepAwake.activated).toHaveLength(1)
  expect(mockKeepAwake.deactivated).toHaveLength(0)
  await view.unmount()
  expect(mockKeepAwake.deactivated).toEqual([tag])
})

it('withdraws a sign-in\'s request as soon as the sign-in is given up, while it is still current', async () => {
  const view = await render(<EncryptionPairingReceive session={session} chatURL='https://chat.test' onComplete={() => {}} signingIn />)
  await act(async () => {})
  expect(mockReceivers[0].dispose).not.toHaveBeenCalled()
  // 返回 on the approval page: the store calls these before the sign-in stops being current.
  mockCancels.forEach(leave => leave())
  expect(mockReceivers[0].dispose).toHaveBeenCalledTimes(1)
  await view.unmount()
  expect(mockCancels.size).toBe(0)
})
