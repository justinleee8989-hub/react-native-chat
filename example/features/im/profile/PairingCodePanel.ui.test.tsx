import React from 'react'
import { expect, it, jest } from '@jest/globals'
import { fireEvent, render } from '@testing-library/react-native'
import { PairingCodePanel } from './PairingCodePanel'

jest.mock('expo-localization', () => ({ getLocales: () => [{ languageTag: 'zh-CN' }], useLocales: () => [{ languageTag: 'zh-CN' }] }))
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn() }), useFocusEffect: jest.fn() }))
jest.mock('../application/store', () => ({ reportError: jest.fn() }))
jest.mock('../contacts/FriendQRCode', () => ({ ProductQRCode: () => null }))

it('switches to the check code once it comes, a box a digit, and back to the QR code on asking', async () => {
  const view = await render(<PairingCodePanel qr='qr-fixture' failure={undefined} refresh={jest.fn()} />)
  expect(view.getByText('用已登录设备的「我的 › 设备」扫一扫')).toBeTruthy()
  expect(view.getByText('等待确认 · 5 分钟内有效')).toBeTruthy()
  await view.rerender(<PairingCodePanel qr='qr-fixture' checkCode='592 403' failure={undefined} refresh={jest.fn()} />)
  expect(view.getByText('在另一台设备上输入验证码')).toBeTruthy()
  expect(view.getByLabelText('验证码 592 403')).toBeTruthy()
  for (const digit of '592403')
    expect(view.getByText(digit)).toBeTruthy()
  expect(view.queryByText(' ')).toBeNull()
  expect(view.getByText('不是我发起的？重新生成')).toBeTruthy()
  await fireEvent.press(view.getByText('扫码确认'))
  expect(view.getByText('用已登录设备的「我的 › 设备」扫一扫')).toBeTruthy()
})

it('a request that ended shows only why, and refresh', async () => {
  const refresh = jest.fn()
  const view = await render(<PairingCodePanel qr='' failure={new Error('expired')} refresh={refresh} />)
  expect(view.queryByText('扫码确认')).toBeNull()
  await fireEvent.press(view.getByText('刷新二维码'))
  expect(refresh).toHaveBeenCalledTimes(1)
})
