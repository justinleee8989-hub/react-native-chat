import { expect, it, jest } from '@jest/globals'
import { act, renderHook } from '@testing-library/react-native'
import { ServerError } from '../../shared/product-error'
import { useResetCode } from './useResetCode'

const mockSend = jest.fn<(email: string, mode: string, invitation: string) => Promise<void>>()
jest.mock('../../auth/account-api', () => ({
  createAccountService: () => ({ sendCode: mockSend }),
  emailVerificationEnabled: true,
  isValidEmail: () => true,
}))
jest.mock('../../config', () => ({ platformID: 1 }))
jest.mock('../../shared/useResendCooldown', () => ({ useResendCooldown: () => ({ cooldown: 0, start: () => {} }) }))

it('says at once that this server cannot reset by code, not 没有权限 after the code is typed', async () => {
  mockSend.mockRejectedValueOnce(new ServerError({ errCode: 1002, errMsg: 'encryption reset requires delivered verification' }))
  const { result } = await renderHook(() => useResetCode('https://chat.test'))
  await act(async () => result.current.setEmail('alice@example.test'))
  await expect(result.current.send(() => true)).rejects.toMatchObject({ key: 'e2ee.resetUnavailable' })
  expect(result.current.sent).toBe(false)
})

it('passes any other failure on as it is', async () => {
  const offline = new Error('fetch failed: offline')
  mockSend.mockRejectedValueOnce(offline)
  const { result } = await renderHook(() => useResetCode('https://chat.test'))
  await expect(result.current.send(() => true)).rejects.toBe(offline)
})
