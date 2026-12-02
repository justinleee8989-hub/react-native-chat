import React from 'react'
import { View } from 'react-native'
import { expect, it, jest } from '@jest/globals'
import { render } from '@testing-library/react-native'
import { useStartupChatDiagnostics, useStartupCoverDiagnostics } from './useStartupDiagnostics'

let mockPath = '/(tabs)/chats'
const mockChat = jest.fn()
const mockCover = jest.fn()
jest.mock('expo-router', () => ({ usePathname: () => mockPath }))
jest.mock('../shared/diagnostics', () => ({ diagnosticsEnabled: true }))
jest.mock('./startup-diagnostics', () => ({ startupDiagnostics: {
  chat: (...args: unknown[]) => mockChat(...args),
  coverHidden: (...args: unknown[]) => mockCover(...args),
} }))

function Probe ({ hidden = false, id = 'sg_team' }: { hidden?: boolean, id?: string }) {
  useStartupCoverDiagnostics('account:token', hidden)
  const testID = useStartupChatDiagnostics('account:token', id)
  return <View testID={testID} />
}

it('ignores off-screen preloads and observes only the selected chat route commit', async () => {
  mockPath = '/(tabs)/chats'
  const view = await render(<Probe />)
  expect(mockChat).not.toHaveBeenCalled()
  expect(view.queryByTestId('xim-startup-chat')).toBeNull()
  mockPath = '/chats/sg_team'
  await view.rerender(<Probe />)
  expect(mockChat).toHaveBeenCalledWith('account:token', 'sg_team', 'chat-route-commit')
  expect(view.getByTestId('xim-startup-chat')).toBeTruthy()
})

it('records the committed cover state without claiming native splash completion', async () => {
  mockPath = '/(tabs)/chats'
  const view = await render(<Probe />)
  expect(mockCover).not.toHaveBeenCalled()
  await view.rerender(<Probe hidden />)
  expect(mockCover).toHaveBeenCalledWith('account:token')
  expect(mockChat).not.toHaveBeenCalled()
})

it.each(['/chats/conversation/sg_team', '/chats/readers/sg_team', '/chats/search/sg_team', '/chats/%ZZ'])('does not call a secondary or malformed route an opened chat: %s', async path => {
  mockPath = path
  const view = await render(<Probe />)
  expect(mockChat).not.toHaveBeenCalled()
  expect(view.queryByTestId('xim-startup-chat')).toBeNull()
})

it('recognizes the actual chat route with an encoded identifier', async () => {
  mockPath = '/chats/sg_%E7%BE%A4'
  await render(<Probe id='sg_群' />)
  expect(mockChat).toHaveBeenCalledWith('account:token', 'sg_群', 'chat-route-commit')
})
