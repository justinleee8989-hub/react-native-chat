import { expect, it, jest } from '@jest/globals'
import type { IMessage } from '@kesha-antonov/react-native-chat'
import { renderHook } from '@testing-library/react-native'
import type { IMMessage } from '@/features/im/domain/types'
import { encodeSignal } from '../calls/signaling'
import { useChatRows } from './useChatRows'

jest.mock('expo-router', () => ({ useRouter: () => ({ push: () => {} }) }))
jest.mock('@/features/im/application/store', () => ({ calls: { subscribe: () => () => {}, snapshot: () => mockCallState }, serverSequencePage: () => () => Promise.resolve(), reportError: () => {}, retryMessage: () => Promise.resolve() }))
jest.mock('./chat-file', () => ({ chatFileMenu: ['saveToPhone', 'openWith'], isUserCancel: () => false, runChatFileAction: jest.fn() }))
jest.mock('./MessageCustomContent', () => ({ MessageCustomContent: () => null }))
jest.mock('./ProductMessage', () => ({ ProductBubble: () => null, ProductMessage: () => null }))

const mockCallState: { outcomes: Record<string, unknown> } = { outcomes: {} }
const room = 'imcall-11111111-1111-4111-8111-111111111111'
const message = (clientMsgID: string, content: string, sendTime: number): IMMessage => ({
  clientMsgID, contentType: 101, status: 2, sendID: 'me', recvID: 'peer', sendTime, textElem: { content },
} as IMMessage)

const rows = async (rawMessages: IMMessage[]) => (await renderHook(() => useChatRows({
  id: 'si_me_peer',
  rawMessages,
  extras: { map: (m: IMessage) => m, react: () => {} },
  selfID: 'me',
  isGroup: false,
  requestCall: () => {},
  onRevoke: () => {},
}))).result.current.messages

it('keeps a call on one list row when its final record replaces the invitation', async () => {
  const text = message('text', 'hello', 1000)
  const invite = message('invite', encodeSignal({ room, expires: 45000, kind: 'invite' }), 2000)
  const cancel = message('cancel', encodeSignal({ room, expires: 45000, kind: 'cancel' }), 3000)
  const ringing = await rows([invite, text])
  const ended = await rows([cancel, invite, text])
  expect(ringing.map(row => [row._id, row.listKey])).toEqual([['invite', `call:${room}`], ['text', undefined]])
  expect(ended.map(row => [row._id, row.listKey])).toEqual([['cancel', `call:${room}`], ['text', undefined]])
})

it('gives the call key to one row only when more of the call stay visible', async () => {
  const invite = message('invite', encodeSignal({ room, expires: 45000, kind: 'invite' }), 2000)
  const accept = message('accept', encodeSignal({ room, expires: 45000, kind: 'accept' }), 3000)
  expect((await rows([accept, invite])).map(row => row.listKey)).toEqual([`call:${room}`, undefined])
})

it('offers saving a received file first in its menu, and not before it is delivered', async () => {
  const media = { url: 'https://files.example.test/c', mime: 'application/pdf', name: 'a.pdf', size: 3, width: 0, height: 0, duration: 0, key: 'k', noncePrefix: 'n', kind: 'file' as const }
  const file = { ...message('file', '', 1000), contentType: 105, sendID: 'peer', recvID: 'me', encryptedAttachment: media } as IMMessage
  const { result } = await renderHook(() => useChatRows({
    id: 'si_me_peer', rawMessages: [file, { ...file, clientMsgID: 'sending', status: 1 }], extras: { map: (m: IMessage) => m, react: () => {} },
    selfID: 'me', isGroup: false, requestCall: () => {}, onRevoke: () => {},
  }))
  const [delivered, sending] = ['file', 'sending'].map(id => result.current.messages.find(row => row._id === id)!)
  const copy = { key: 'copy', label: '复制', onPress: () => {} }
  expect(result.current.messageActions(delivered, [copy]).map(action => action.key).slice(0, 3)).toEqual(['file.saveToPhone', 'file.openWith', 'copy'])
  expect(result.current.messageActions(sending, [copy]).map(action => action.key)).toEqual(['copy'])
})

// A row draws the newer message's time under itself: it names that message, so it draws again
// when another message comes in between (reconnecting) or the newer one gets its server time.
it('names each row its newer neighbour, which changes when a message comes in between', async () => {
  const newerOf = (list: IMessage[]) => list.map(row => [row._id, (row as IMessage & { imNewer?: string }).imNewer])
  const older = message('a', 'a', 1000)
  const newer = message('b', 'b', 3000)
  expect(newerOf(await rows([newer, older]))).toEqual([['b', undefined], ['a', 'b@3000']])
  expect(newerOf(await rows([newer, message('c', 'c', 2000), older]))).toEqual([['b', undefined], ['c', 'b@3000'], ['a', 'c@2000']])
})
