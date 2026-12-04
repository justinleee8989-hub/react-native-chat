import React from 'react'
import { Platform } from 'react-native'
import { beforeEach, expect, it, jest } from '@jest/globals'
import { fireEvent, render, screen } from '@testing-library/react-native'
import type { createWebProductSession } from '../infrastructure/e2ee/web/product-session'
import { getEncryptionSession } from '../infrastructure/openim/client'
import { ProductError } from '../shared/product-error'
import { ensureEncryption } from './encryption-readiness'
import Settings from './encryption/Settings'
import EncryptionSettingsScreen from './EncryptionSettingsScreen'

jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn(), canGoBack: () => false, replace: jest.fn() }), useFocusEffect: jest.fn() }))
jest.mock('expo-localization', () => ({ getLocales: () => [{ languageTag: 'zh-CN' }], useLocales: () => [{ languageTag: 'zh-CN' }] }))
jest.mock('react-native-safe-area-context', () => ({ ...jest.requireActual<object>('react-native-safe-area-context'), useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) }))
jest.mock('../navigation/DesktopNavigation', () => ({ useDesktopNavigation: () => undefined }))
jest.mock('../shared/ProductToast', () => ({ ProductToast: () => null }))
jest.mock('../application/store', () => ({
  captureOpenIMSession: () => () => true,
  useOpenIM: () => ({ session: { userID: 'fixture', imToken: 'im-fixture', chatToken: 'chat-fixture' }, config: { chat: 'https://chat.example.test' } }),
  logout: jest.fn(),
}))
jest.mock('../auth/LoginScreen', () => () => null)
jest.mock('../infrastructure/openim/client', () => ({ getEncryptionSession: jest.fn() }))
jest.mock('./encryption/Devices', () => () => null)
jest.mock('./encryption-readiness', () => ({ ensureEncryption: jest.fn(), setEncryptionReadiness: jest.fn() }))

type Owner = ReturnType<typeof createWebProductSession>
const status = jest.fn<Owner['actions']['status']>()
const setup = jest.fn<Owner['setup']>()
const owner = { actions: { status }, setup } as unknown as Awaited<ReturnType<typeof getEncryptionSession>>

beforeEach(() => {
  jest.clearAllMocks()
  // Browsers give WebCrypto and protected storage only to secure origins.
  Object.defineProperty(globalThis, 'isSecureContext', { value: true, configurable: true })
  status.mockResolvedValue({ kind: 'enrollment', enrollment: 'new', deviceID: 'xd_fixture' })
  jest.mocked(ensureEncryption).mockReturnValue(new Promise(() => {}))
  jest.mocked(getEncryptionSession).mockResolvedValue(owner)
})

it('reloads a failed Web session through the real page, then turns encryption on by itself', async () => {
  jest.mocked(getEncryptionSession).mockRejectedValueOnce(new Error('offline')).mockResolvedValue(owner)
  await render(<EncryptionSettingsScreen />)
  await fireEvent.press(await screen.findByRole('button', { name: '重新加载' }))
  expect(await screen.findByText('正在准备本设备…')).toBeTruthy()
  expect(getEncryptionSession).toHaveBeenCalledTimes(2)
  expect(ensureEncryption).toHaveBeenCalledTimes(1)
  expect(setup).not.toHaveBeenCalled()
})

it('reloads a failed first status lookup and offers no setup step to press', async () => {
  status.mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ kind: 'enrollment', enrollment: 'new', deviceID: 'xd_fixture' })
  await render(<Settings owner={owner} baseURL='https://chat.example.test' userID='fixture-user' />)
  await fireEvent.press(await screen.findByRole('button', { name: '重新加载' }))
  expect(await screen.findByText('正在准备本设备…')).toBeTruthy()
  expect(screen.queryByRole('button', { name: '设置此设备的加密身份' })).toBeNull()
  expect(screen.queryByRole('button', { name: '生成恢复码' })).toBeNull()
  expect(status).toHaveBeenCalledTimes(2)
})

it('retries turning encryption on after a failure without any step from the user', async () => {
  jest.mocked(ensureEncryption).mockRejectedValueOnce(new Error('offline')).mockResolvedValue('ready')
  status.mockResolvedValueOnce({ kind: 'enrollment', enrollment: 'new', deviceID: 'xd_fixture' }).mockResolvedValueOnce({ kind: 'enrollment', enrollment: 'new', deviceID: 'xd_fixture' }).mockResolvedValue({ kind: 'enrollment', deviceID: 'xd_fixture', enrollment: 'active' })
  await render(<Settings owner={owner} baseURL='https://chat.example.test' userID='fixture-user' />)
  await fireEvent.press(await screen.findByRole('button', { name: '重试加载' }))
  expect(await screen.findByText('有新设备登录时，可以在这台设备上确认。')).toBeTruthy()
  expect(ensureEncryption).toHaveBeenCalledTimes(2)
  expect(screen.getByText('备份恢复码')).toBeTruthy()
})

it('says encryption is unavailable on an insecure origin instead of opening a session', async () => {
  const os = Platform.OS
  Platform.OS = 'web'
  Object.defineProperty(globalThis, 'isSecureContext', { value: false, configurable: true })
  try {
    await render(<EncryptionSettingsScreen />)
    expect(screen.getByText('需要安全连接')).toBeTruthy()
    expect(getEncryptionSession).not.toHaveBeenCalled()
  } finally {
    Platform.OS = os
  }
})

it('offers the recovery code on a later browser of the account', async () => {
  status.mockResolvedValue({ kind: 'enrollment', deviceID: 'xd_fixture', enrollment: 'restore' })
  await render(<Settings owner={owner} baseURL='https://chat.example.test' userID='fixture-user' />)
  expect(await screen.findByRole('button', { name: '用恢复码确认' })).toBeTruthy()
  expect(ensureEncryption).not.toHaveBeenCalled()
})

it('shows a wrong recovery code under the button and keeps the page, with no reload to press', async () => {
  const restore = jest.fn<Owner['actions']['restore']>().mockRejectedValue(new ProductError('e2ee.recoveryCodeWrong'))
  const restoring = { actions: { status, restore }, setup } as unknown as Owner
  status.mockResolvedValue({ kind: 'enrollment', deviceID: 'xd_fixture', enrollment: 'restore' })
  await render(<Settings owner={restoring} baseURL='https://chat.example.test' userID='fixture-user' />)
  await fireEvent.changeText(await screen.findByLabelText('恢复码'), 'WRONG-CODE')
  await fireEvent.press(screen.getByRole('button', { name: '用恢复码确认' }))
  expect(await screen.findByText('恢复码不正确，请核对后重新输入。')).toBeTruthy()
  expect(restore).toHaveBeenCalledTimes(1)
  expect(screen.queryByRole('button', { name: '重试加载' })).toBeNull()
  expect(screen.queryByRole('button', { name: '重新加载' })).toBeNull()
  expect(screen.getByLabelText('恢复码')).toBeTruthy()
})

it('resets lost account keys with the email code after the warning', async () => {
  const reset = jest.fn<Owner['actions']['reset']>().mockResolvedValue({ kind: 'enrollment', deviceID: 'xd_fixture', enrollment: 'active' })
  const resetting = { actions: { status, reset }, setup } as unknown as Owner
  status.mockResolvedValue({ kind: 'enrollment', deviceID: 'xd_fixture', enrollment: 'restore' })
  await render(<Settings owner={resetting} baseURL='https://chat.example.test' userID='fixture-user' />)
  await fireEvent.press(await screen.findByText('丢了恢复码，也没有其他设备？'))
  await fireEvent.changeText(screen.getByLabelText('邮箱'), 'fixture@example.test')
  await fireEvent.changeText(screen.getByLabelText('邮箱验证码'), '246810')
  await fireEvent.press(screen.getByRole('button', { name: '重置安全信息' }))
  expect(reset).not.toHaveBeenCalled()
  await fireEvent.press(await screen.findByRole('button', { name: '确认重置' }))
  expect(reset).toHaveBeenCalledWith({ email: 'fixture@example.test', code: '246810' })
  expect(await screen.findByText('有新设备登录时，可以在这台设备上确认。')).toBeTruthy()
})
