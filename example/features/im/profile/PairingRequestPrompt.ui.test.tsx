import React from 'react'
import { beforeEach, expect, it, jest } from '@jest/globals'
import { act, fireEvent, render } from '@testing-library/react-native'
import { createHash } from 'node:crypto'
import { pairingCheckCode } from '../e2ee/pairing-signal'
import { pairOfferDetails, sendPairSignal } from '../infrastructure/e2ee/pairing-api'
import { openPairingRequests } from './pairing-request-source'
import { PairingRequestPrompt } from './PairingRequestPrompt'

jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn() }), useFocusEffect: jest.fn() }))
jest.mock('expo-localization', () => ({ getLocales: () => [{ languageTag: 'zh-CN' }], useLocales: () => [{ languageTag: 'zh-CN' }] }))
jest.mock('../application/store', () => ({
  captureOpenIMSession: () => () => true,
  useOpenIM: () => ({ session: { userID: 'alice', imToken: 'im-fixture', chatToken: 'chat-fixture' }, config: { chat: 'https://chat.test' } }),
}))
jest.mock('../shared/shared', () => {
  const { Button, Text, View } = require('react-native')
  // `back` stands for Android back (and the other ways of closing it without choosing).
  return { Confirm: ({ title, message, confirmLabel, cancelLabel, onConfirm, onCancel, onDismiss, error, children }: React.PropsWithChildren<{ title?: string, message: string, confirmLabel?: string, cancelLabel?: string, onConfirm: () => void, onCancel: () => void, onDismiss?: () => void, error?: string }>) => (
    <View><Text>{title}</Text><Text>{message}</Text>{children}{!!error && <Text>{error}</Text>}<Button title={confirmLabel ?? 'confirm'} onPress={onConfirm} /><Button title={cancelLabel ?? 'cancel'} onPress={onCancel} /><Button title='back' onPress={onDismiss ?? onCancel} /></View>
  ) }
})
jest.mock('./encryption-readiness', () => ({ useEncryptionReadiness: () => 'ready' }))
jest.mock('./pairing-request-source', () => ({ openPairingRequests: jest.fn() }))
jest.mock('../infrastructure/e2ee/pairing-api', () => ({ ...jest.requireActual<typeof import('../infrastructure/e2ee/pairing-api')>('../infrastructure/e2ee/pairing-api'), sendPairSignal: jest.fn(), pairOfferDetails: jest.fn() }))
const mockListeners = new Set<(notice: unknown) => void>()
jest.mock('../infrastructure/openim/client', () => ({
  client: { on: (_event: string, listener: (notice: unknown) => void) => {
    mockListeners.add(listener); return () => mockListeners.delete(listener) 
  } },
}))

const sha256 = async (bytes: Uint8Array) => new Uint8Array(createHash('sha256').update(bytes).digest())
const nonce = new Uint8Array(32).fill(5)
const approve = jest.fn<(qr: string) => Promise<void>>(async () => {})
const requestID = '03'.repeat(32)
/** A pairing v2 QR (pairing-wire.ts): u16-length-prefixed fields, base64url. */
const qr = () => {
  const time = (value: number) => {
    const bytes = new Uint8Array(8)
    new DataView(bytes.buffer).setBigInt64(0, BigInt(value))
    return bytes
  }
  const issued = Date.now()
  const parts = [Buffer.from('https://chat.test'), Buffer.from('alice'), Buffer.from('xd_newdevice'), new Uint8Array(32).fill(1), new Uint8Array(32).fill(2), new Uint8Array(32).fill(3), time(issued), time(issued + 299000)]
  return 'xim-pair:xim-pair-v2.' + Buffer.concat(parts.flatMap(part => [Buffer.from([part.length >> 8, part.length & 255]), Buffer.from(part)])).toString('base64url')
}
const signal = (kind: string, payload: Uint8Array, toDeviceID = '') => ({
  key: 'xim.e2ee.pair.signal',
  data: JSON.stringify({ userID: 'alice', deviceID: 'xd_newdevice', toDeviceID, sessionID: requestID, kind, payload: Buffer.from(payload).toString('base64') }),
})
const emit = async (notice: unknown) => {
  await act(async () => {
    mockListeners.forEach(listener => listener(notice))
    for (let i = 0; i < 10; i++)
      await Promise.resolve()
  })
}

beforeEach(() => {
  jest.clearAllMocks()
  mockListeners.clear()
  jest.mocked(sendPairSignal).mockResolvedValue(undefined)
  jest.mocked(pairOfferDetails).mockResolvedValue(undefined)
  jest.mocked(openPairingRequests).mockResolvedValue({ deviceID: 'xd_phone', sha256, random: () => nonce.slice(), approve })
})

const reachCodeEntry = async (view: Awaited<ReturnType<typeof render>>) => {
  await act(async () => {})
  const request = qr()
  await emit(signal('offer', await sha256(new TextEncoder().encode(request))))
  expect(view.getByText('新设备登录')).toBeTruthy()
  await fireEvent.press(view.getByText('核对'))
  await act(async () => {})
  expect(sendPairSignal).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: 'nonce', toDeviceID: 'xd_newdevice', deviceID: 'xd_phone' }))
  await emit(signal('reveal', new TextEncoder().encode(request), 'xd_phone'))
  const code = (await pairingCheckCode(request, nonce, sha256)).replace(' ', '')
  return { request, code, wrong: code === '000000' ? '111111' : '000000' }
}
const typeCode = async (view: Awaited<ReturnType<typeof render>>, code: string) => {
  const field = view.getByTestId('pairing-code-entry')
  // No one-time-code suggestions: a texted code must not fill this in.
  expect(field.props.textContentType).toBe('none')
  expect(field.props.autoComplete).toBe('off')
  await fireEvent.changeText(field, code)
  await fireEvent.press(view.getByText('允许登录'))
  await act(async () => {})
}

it('asks about a new device, takes the code it shows after Check, and approves it', async () => {
  const view = await render(<PairingRequestPrompt />)
  const { request, code, wrong } = await reachCodeEntry(view)
  // The code is never shown here: only typing what the new device shows approves.
  expect(view.queryByText(/^\d{3} \d{3}$/)).toBeNull()
  await typeCode(view, wrong)
  expect(view.getByText('验证码不正确，还可以试 2 次')).toBeTruthy()
  expect(approve).not.toHaveBeenCalled()
  await typeCode(view, code)
  expect(approve).toHaveBeenCalledWith(request)
  expect(view.queryByText('新设备登录')).toBeNull()
})

it('voids the request after three wrong codes', async () => {
  const view = await render(<PairingRequestPrompt />)
  const { wrong } = await reachCodeEntry(view)
  for (let i = 0; i < 3; i++)
    await typeCode(view, wrong)
  expect(view.getByText('验证码多次不正确，这次请求已作废。')).toBeTruthy()
  expect(approve).not.toHaveBeenCalled()
})

it('Not me declines the request and suggests changing the password', async () => {
  const view = await render(<PairingRequestPrompt />)
  await reachCodeEntry(view)
  await fireEvent.press(view.getByText('不是我'))
  expect(view.getByText('已拒绝这台设备。如果不是你本人在登录，请尽快修改密码。')).toBeTruthy()
  expect(approve).not.toHaveBeenCalled()
})

it('drops a request whose revealed code does not match its offer', async () => {
  const view = await render(<PairingRequestPrompt />)
  await act(async () => {})
  await emit(signal('offer', new Uint8Array(32)))
  await fireEvent.press(view.getByText('核对'))
  await act(async () => {})
  await emit(signal('reveal', new TextEncoder().encode(qr()), 'xd_phone'))
  expect(view.getByText('无法核对这次请求，已忽略。请在新设备上刷新后重试。')).toBeTruthy()
  expect(approve).not.toHaveBeenCalled()
})

it('ignoring a request closes it and does not bring it back', async () => {
  const view = await render(<PairingRequestPrompt />)
  await act(async () => {})
  const offer = signal('offer', new Uint8Array(32))
  await emit(offer)
  await fireEvent.press(view.getByText('忽略'))
  await emit(offer)
  expect(view.queryByText('新设备登录')).toBeNull()
  expect(sendPairSignal).not.toHaveBeenCalled()
})

it('shows which device is asking and from where, as the server filed it', async () => {
  jest.mocked(pairOfferDetails).mockResolvedValue({ deviceID: 'xd_newdevice', model: 'iPhone 15', os: 'iOS 18.2', ip: '113.88.12.34', location: '广东 深圳' })
  const view = await render(<PairingRequestPrompt />)
  await reachCodeEntry(view)
  expect(pairOfferDetails).toHaveBeenCalledWith(expect.anything(), requestID, 'xd_newdevice')
  expect(view.getByText('输入验证码')).toBeTruthy()
  expect(view.getByText('输入 iPhone 15 上显示的 6 位数字。不是你本人在登录，请选「不是我」。')).toBeTruthy()
})

it('names the device and its address on the request, and falls back to its ID', async () => {
  const view = await render(<PairingRequestPrompt />)
  await act(async () => {})
  await emit(signal('offer', new Uint8Array(32)))
  expect(view.getByText('有设备正在登录你的账号。如果是你本人，点「核对」并输入新设备上的验证码。')).toBeTruthy()
  // Nothing filed: the short ID stands in.
  expect(view.getByText('设备 ID newdevic')).toBeTruthy()
  await fireEvent.press(view.getByText('忽略'))
  jest.mocked(pairOfferDetails).mockResolvedValue({ deviceID: 'xd_newdevice', model: 'iPhone 15', os: 'iOS 18.2', ip: '113.88.12.34', location: '广东 深圳' })
  // An ignored request stays closed; the device asks again with a new one.
  const again = signal('offer', new Uint8Array(32))
  await emit({ ...again, data: again.data.replace(requestID, '04'.repeat(32)) })
  // The model, then the system on a line of its own, so a long model cannot push it out of view.
  expect(view.getByText('iPhone 15')).toBeTruthy()
  expect(view.getByText('iOS 18.2')).toBeTruthy()
  expect(view.getByText('广东 深圳 · 113.88.12.34')).toBeTruthy()
})

it('going back from the code field sets the request aside without declining the device', async () => {
  const view = await render(<PairingRequestPrompt />)
  await reachCodeEntry(view)
  await fireEvent.press(view.getByText('back'))
  await act(async () => {})
  expect(sendPairSignal).not.toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: 'close' }))
  expect(view.queryByText('已拒绝这台设备。如果不是你本人在登录，请尽快修改密码。')).toBeNull()
  expect(view.queryByTestId('pairing-code-entry')).toBeNull()
})

it('says the request is void when the new device leaves its page while the code is asked for', async () => {
  const view = await render(<PairingRequestPrompt />)
  const { request } = await reachCodeEntry(view)
  await emit(signal('withdraw', await sha256(new TextEncoder().encode(request))))
  expect(view.queryByTestId('pairing-code-entry')).toBeNull()
  expect(view.getByText('新设备已离开确认页面，这次请求已作废。请回到新设备的确认页面，它会重新发起请求。')).toBeTruthy()
})
