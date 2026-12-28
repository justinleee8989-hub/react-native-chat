import React from 'react'
import { beforeEach, expect, it, jest } from '@jest/globals'
import { fireEvent, render, screen } from '@testing-library/react-native'
import { loadContactSafety } from '../infrastructure/e2ee/contact-safety'
import ContactSafetyScreen from './ContactSafetyScreen'

jest.mock('expo-localization', () => ({
  getLocales: () => [{ languageTag: 'zh-CN' }],
  useLocales: () => [{ languageTag: 'zh-CN' }],
}))

const mockSession = {
  session: { userID: 'fixture', imToken: 'im-fixture', chatToken: 'chat-fixture' },
  config: { chat: 'https://chat.example.test' },
}
jest.mock('expo-router', () => ({ useLocalSearchParams: () => ({ id: 'peer' }) }))
jest.mock('../application/store', () => ({
  captureOpenIMSession: () => () => true,
  useOpenIM: () => mockSession,
}))
jest.mock('../auth/LoginScreen', () => () => null)
jest.mock('../infrastructure/e2ee/contact-safety', () => ({ loadContactSafety: jest.fn() }))
jest.mock('../ui/ProductPage', () => {
  const { Text, View } = require('react-native')
  return {
    ProductPage: ({ children, error }: React.PropsWithChildren<{ error?: string }>) => <View>{error ? <Text>{error}</Text> : null}{children}</View>,
    ProductInset: ({ children }: React.PropsWithChildren) => <View>{children}</View>,
  }
})
jest.mock('./FriendQRCode', () => ({ ProductQRCode: () => null }))
jest.mock('./QRScanner', () => ({ QRScanner: () => null }))

const decimal = '1234567890'.repeat(6)
const load = jest.mocked(loadContactSafety)

beforeEach(() => {
  jest.clearAllMocks()
})

it('requires matching explicit proof before marking a changed code as verified', async () => {
  load
    .mockResolvedValueOnce({ decimal, qrPayload: 'fixture-qr', changed: true, verified: false, previouslyVerified: true })
    .mockResolvedValueOnce({ decimal, qrPayload: 'fixture-qr', changed: false, verified: true, previouslyVerified: true })
  await render(<ContactSafetyScreen />)
  expect(await screen.findByText(/你核对过的联系人安全码已变化/)).toBeTruthy()
  expect(load).toHaveBeenCalledTimes(1)
  await fireEvent.changeText(screen.getByLabelText('对方提供的 60 位数字'), decimal)
  await fireEvent.press(screen.getByRole('button', { name: '核对数字' }))
  expect(await screen.findByText('已核对账号安全码。')).toBeTruthy()
  expect(load).toHaveBeenLastCalledWith(expect.anything(), 'peer', { proof: decimal })
  expect(load).toHaveBeenCalledTimes(2)
})

it('accepts a changed code without comparing, after which it is no longer verified', async () => {
  load
    .mockResolvedValueOnce({ decimal, qrPayload: 'fixture-qr', changed: true, verified: false, previouslyVerified: false })
    .mockResolvedValueOnce({ decimal, qrPayload: 'fixture-qr', changed: false, verified: false, previouslyVerified: false })
  await render(<ContactSafetyScreen />)
  expect(await screen.findByText('对方的安全码已变化，请重新核对。')).toBeTruthy()
  await fireEvent.press(screen.getByRole('button', { name: '接受新的安全码' }))
  expect(load).toHaveBeenLastCalledWith(expect.anything(), 'peer', { accept: true })
  expect(await screen.findByRole('button', { name: '核对数字' })).toBeTruthy()
  expect(screen.queryByText('对方的安全码已变化，请重新核对。')).toBeNull()
})
