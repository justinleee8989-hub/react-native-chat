import React from 'react'
import { AppState, Text } from 'react-native'
import { beforeEach, expect, it, jest } from '@jest/globals'
import { act, render } from '@testing-library/react-native'
import { useEncryptionReadiness } from './encryption-readiness'
import { prepareEncryption } from './encryption-readiness-source'

const signIn = { imToken: 'im-fixture' }
jest.mock('../application/store', () => ({
  useOpenIM: () => ({ session: { userID: 'alice', imToken: signIn.imToken, chatToken: 'chat-fixture' }, config: { chat: 'https://chat.test' } }),
}))
jest.mock('./encryption-readiness-source', () => ({ prepareEncryption: jest.fn() }))

const prepare = jest.mocked(prepareEncryption)
const Probe = () => <Text>{useEncryptionReadiness() ?? 'unknown'}</Text>

beforeEach(() => {
  prepare.mockReset()
  signIn.imToken = 'im-fixture'
})

it('checks a stale setup again when a screen shows it and when the app comes back', async () => {
  let appState: ((state: string) => void) | undefined
  const listen = jest.spyOn(AppState, 'addEventListener').mockImplementation(((_type: string, listener: (state: string) => void) => {
    appState = listener
    return { remove: jest.fn() }
  }) as typeof AppState.addEventListener)
  // A check that overlapped the first setup saw the account keys on the server but not here yet.
  prepare.mockResolvedValueOnce('setup')
  const first = await render(<Probe />)
  expect(await first.findByText('setup')).toBeTruthy()

  // Back from the background: still not set up, asked once more.
  prepare.mockResolvedValueOnce('setup')
  await act(async () => appState?.('active'))
  expect(prepare).toHaveBeenCalledTimes(2)
  expect(first.getByText('setup')).toBeTruthy()

  // The chat opens: a new screen with the stale value checks again and the banner goes away.
  prepare.mockResolvedValueOnce('ready')
  const chat = await render(<Probe />)
  expect(await chat.findByText('ready')).toBeTruthy()
  expect(await first.findByText('ready')).toBeTruthy()
  expect(prepare).toHaveBeenCalledTimes(3)

  // Once ready, neither another screen nor a return to the app asks again.
  await render(<Probe />)
  await act(async () => appState?.('active'))
  expect(prepare).toHaveBeenCalledTimes(3)
  listen.mockRestore()
})

it('a later sign-in of the same account checks again: it may be a device the account has not let in', async () => {
  const listen = jest.spyOn(AppState, 'addEventListener').mockImplementation((() => ({ remove: jest.fn() })) as unknown as typeof AppState.addEventListener)
  signIn.imToken = 'im-first'
  prepare.mockResolvedValueOnce('ready')
  const first = await render(<Probe />)
  expect(await first.findByText('ready')).toBeTruthy()
  first.unmount()

  // Removed from another device and signed in again (or approval skipped): not ready any more.
  signIn.imToken = 'im-second'
  prepare.mockResolvedValueOnce('setup')
  const second = await render(<Probe />)
  expect(await second.findByText('setup')).toBeTruthy()
  expect(prepare).toHaveBeenCalledTimes(2)
  listen.mockRestore()
})
