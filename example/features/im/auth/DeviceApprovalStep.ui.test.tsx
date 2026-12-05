import React from 'react'
import { beforeEach, expect, it, jest } from '@jest/globals'
import { act, fireEvent, render } from '@testing-library/react-native'
import { cancelDeviceApproval, finishDeviceApproval, resetDeviceApproval, restoreDeviceApproval } from '../application/store'
import { DeviceApprovalStep } from './DeviceApprovalStep'

const session = { userID: 'alice', imToken: '', chatToken: 'chat-fixture' }
let mockPaired: (() => void) | undefined
let mockError = ''
jest.mock('expo-localization', () => ({ getLocales: () => [{ languageTag: 'zh-CN' }], useLocales: () => [{ languageTag: 'zh-CN' }] }))
jest.mock('../application/store', () => ({
  cancelDeviceApproval: jest.fn(),
  finishDeviceApproval: jest.fn(async () => {}),
  restoreDeviceApproval: jest.fn(async () => {}),
  resetDeviceApproval: jest.fn(async () => {}),
  useOpenIM: () => ({ busy: false, error: mockError, config: { chat: 'https://chat.test' } }),
}))
jest.mock('../profile/EncryptionPairingReceive', () => ({ __esModule: true, default: ({ onComplete }: { onComplete: () => void }) => {
  mockPaired = onComplete
  return null
} }))
jest.mock('../shared/shared', () => {
  const { Button, Text, View } = require('react-native')
  return { Confirm: ({ message, confirmLabel, onConfirm, onCancel }: { message: string, confirmLabel?: string, onConfirm: () => void, onCancel: () => void }) => (
    <View><Text>{message}</Text><Button title={`确认${confirmLabel}`} onPress={onConfirm} /><Button title='取消' onPress={onCancel} /></View>
  ) }
})
jest.mock('./AuthForm', () => {
  const { Pressable, Text, TextInput, View } = jest.requireActual<typeof import('react-native')>('react-native')
  return {
    AuthPage: ({ children, title, end, onBack }: React.PropsWithChildren<{ title: string, end?: React.ReactNode, onBack?: () => void }>) => (
      <View>{onBack && <Pressable onPress={onBack}><Text>返回</Text></Pressable>}<Text>{title}</Text>{children}{end}</View>
    ),
    AuthField: ({ label, value, onChangeText }: { label: string, value: string, onChangeText: (value: string) => void }) => <TextInput accessibilityLabel={label} value={value} onChangeText={onChangeText} />,
    AuthLink: ({ title, onPress }: { title: string, onPress: () => void }) => <Pressable onPress={onPress}><Text>{title}</Text></Pressable>,
    AuthButton: ({ title, onPress }: { title: string, onPress: () => void }) => <Pressable onPress={onPress}><Text>{title}</Text></Pressable>,
    AuthNotice: ({ children }: React.PropsWithChildren) => <Text>{children}</Text>,
  }
})

beforeEach(() => {
  jest.clearAllMocks()
  mockPaired = undefined
  mockError = ''
  jest.mocked(finishDeviceApproval).mockResolvedValue(undefined)
  jest.mocked(restoreDeviceApproval).mockResolvedValue(undefined)
})

it('goes on once the other device approves', async () => {
  const view = await render(<DeviceApprovalStep session={session} covered={false} />)
  expect(view.getByText('确认新设备登录')).toBeTruthy()
  expect(finishDeviceApproval).not.toHaveBeenCalled()
  mockPaired?.()
  expect(finishDeviceApproval).toHaveBeenCalledTimes(1)
})

it('hands the recovery code on to let this device in', async () => {
  const view = await render(<DeviceApprovalStep session={session} covered={false} />)
  await fireEvent.press(view.getByText('使用恢复码'))
  await fireEvent.changeText(view.getByLabelText('恢复码'), ' ABCD-EFGH ')
  await fireEvent.press(view.getByText('用恢复码确认'))
  await act(async () => {})
  expect(restoreDeviceApproval).toHaveBeenCalledWith(' ABCD-EFGH ')
})

it('a wrong recovery code is said and the device keeps waiting', async () => {
  jest.mocked(restoreDeviceApproval).mockRejectedValueOnce(new Error('wrong code'))
  const view = await render(<DeviceApprovalStep session={session} covered={false} />)
  await fireEvent.press(view.getByText('使用恢复码'))
  await fireEvent.changeText(view.getByLabelText('恢复码'), 'WRONG')
  await fireEvent.press(view.getByText('用恢复码确认'))
  await act(async () => {})
  expect(view.getByText('操作失败，请稍后重试')).toBeTruthy()
  expect(finishDeviceApproval).not.toHaveBeenCalled()
})

it('cannot go on without being let in: no skip, but a reset when everything is lost', async () => {
  const view = await render(<DeviceApprovalStep session={session} covered={false} />)
  expect(view.queryByText(/跳过/)).toBeNull()
  await fireEvent.press(view.getByText('使用恢复码'))
  await fireEvent.press(view.getByText('丢了恢复码，也没有其他设备？'))
  await fireEvent.changeText(view.getByLabelText('邮箱'), 'alice@example.com')
  await fireEvent.changeText(view.getByLabelText('邮箱验证码'), '123456')
  // The page's title and its button share the words; the button comes last.
  await fireEvent.press(view.getAllByText('重置安全信息').at(-1)!)
  await fireEvent.press(view.getByText('确认确认重置'))
  expect(resetDeviceApproval).toHaveBeenCalledWith('alice@example.com', '123456')
  expect(view.getByText('继续登录')).toBeTruthy()
})

it('back from the reset returns to the recovery code, and from there to pairing', async () => {
  const view = await render(<DeviceApprovalStep session={session} covered={false} />)
  await fireEvent.press(view.getByText('使用恢复码'))
  await fireEvent.press(view.getByText('丢了恢复码，也没有其他设备？'))
  await fireEvent.press(view.getByText('返回'))
  expect(view.getByLabelText('恢复码')).toBeTruthy()
  await fireEvent.press(view.getByText('返回'))
  expect(view.getByText('使用恢复码')).toBeTruthy()
  expect(cancelDeviceApproval).not.toHaveBeenCalled()
})

it('back gives up the sign-in', async () => {
  const view = await render(<DeviceApprovalStep session={session} covered={false} />)
  await fireEvent.press(view.getByText('返回'))
  expect(cancelDeviceApproval).toHaveBeenCalledTimes(1)
})

it('a failure after being let in retries only the last step', async () => {
  const view = await render(<DeviceApprovalStep session={session} covered={false} />)
  mockError = 'network down'
  await act(async () => mockPaired?.())
  expect(finishDeviceApproval).toHaveBeenCalledTimes(1)
  // No new pairing or recovery code: the device is in, only the sign-in is left.
  expect(view.queryByText('使用恢复码')).toBeNull()
  await fireEvent.press(view.getByText('继续登录'))
  expect(finishDeviceApproval).toHaveBeenCalledTimes(2)
})
