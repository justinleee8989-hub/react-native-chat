import React from 'react'
import { beforeEach, expect, it, jest } from '@jest/globals'
import { act, fireEvent, render } from '@testing-library/react-native'
import { createHash } from 'node:crypto'
import { sendPairSignal } from '../infrastructure/e2ee/pairing-api'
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
  return { Confirm: ({ title, message, confirmLabel, cancelLabel, onConfirm, onCancel, children }: React.PropsWithChildren<{ title?: string, message: string, confirmLabel?: string, cancelLabel?: string, onConfirm: () => void, onCancel: () => void }>) => (
    <View><Text>{title}</Text><Text>{message}</Text>{children}<Button title={confirmLabel ?? 'confirm'} onPress={onConfirm} /><Button title={cancelLabel ?? 'cancel'} onPress={onCancel} /></View>
  ) }
})
jest.mock('./encryption-readiness', () => ({ useEncryptionReadiness: () => 'ready' }))
jest.mock('./pairing-request-source', () => ({ openPairingRequests: jest.fn() }))
jest.mock('../infrastructure/e2ee/pairing-api', () => ({ ...jest.requireActual<typeof import('../infrastructure/e2ee/pairing-api')>('../infrastructure/e2ee/pairing-api'), sendPairSignal: jest.fn() }))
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
  jest.mocked(openPairingRequests).mockResolvedValue({ deviceID: 'xd_phone', sha256, random: () => nonce.slice(), approve })
})

it('asks about a new device, shows the check code after Check, and approves it', async () => {
  const view = await render(<PairingRequestPrompt />)
  await act(async () => {})
  const request = qr()
  await emit(signal('offer', await sha256(new TextEncoder().encode(request))))
  expect(view.getByText('新设备请求开启加密')).toBeTruthy()
  await fireEvent.press(view.getByText('核对'))
  await act(async () => {})
  expect(sendPairSignal).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: 'nonce', toDeviceID: 'xd_newdevice', deviceID: 'xd_phone' }))
  await emit(signal('reveal', new TextEncoder().encode(request), 'xd_phone'))
  expect(view.getByText(/^\d{3} \d{3}$/)).toBeTruthy()
  await fireEvent.press(view.getByText('一致，批准'))
  await act(async () => {})
  expect(approve).toHaveBeenCalledWith(request)
  expect(view.queryByText('新设备请求开启加密')).toBeNull()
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
  expect(view.queryByText('新设备请求开启加密')).toBeNull()
  expect(sendPairSignal).not.toHaveBeenCalled()
})
