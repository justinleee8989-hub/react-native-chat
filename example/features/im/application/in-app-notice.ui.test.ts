import { afterEach, expect, it, jest } from '@jest/globals'
import { encodeSignal } from '../calls/signaling'
import type { IMMessage } from '../domain/types'
import { announceMessages, dismissInAppNotice } from './in-app-notice'
import type { Runtime } from './runtime'

// What the banner would show, read from the store the module keeps it in.
jest.mock('../shared/value-store', () => {
  const actual = jest.requireActual<typeof import('../shared/value-store')>('../shared/value-store')
  return {
    valueStore: (initial: unknown) => {
      const store = actual.valueStore(initial)
      ;((globalThis as { noticeStores?: unknown[] }).noticeStores ??= []).push(store)
      return store
    },
  }
})
const room = 'imcall-12345678-1234-1234-1234-123456789abc'
const chat = { conversationID: 'si_me_peer', userID: 'peer', showName: 'nox1', conversationType: 1 }
const runtime = (activeID = '') => ({ state: { session: { userID: 'me' }, conversations: [chat] }, activeID }) as unknown as Runtime
const message = (content: string, over: Partial<IMMessage> = {}) => ({
  clientMsgID: `m-${Math.random()}`,
  sendID: 'peer',
  recvID: 'me',
  contentType: 101,
  status: 2,
  sendTime: Date.now(),
  textElem: { content },
  ...over,
}) as IMMessage
const record = (kind: string, status: string, caller: string, callee: string) =>
  encodeSignal({ version: 2, eventID: `rtc-terminal:${room}`, room, expires: Date.now() + 1000, kind, status, caller, callee, ended: Date.now() } as never)

afterEach(() => dismissInAppNotice())

function announced (item: IMMessage, activeID = '') {
  dismissInAppNotice()
  announceMessages([item], runtime(activeID), false)
  return ((globalThis as unknown as { noticeStores: { get: () => unknown }[] }).noticeStores[0]).get()
}

it('says a message from another chat, not one from the chat in view', () => {
  expect(announced(message('hello'))).toBeTruthy()
  expect(announced(message('hello'), chat.conversationID)).toBeFalsy()
})

it('does not say the record of a call, which its own pages already said, even with the call page over the chat', () => {
  expect(announced(message(record('end', 'ended', 'peer', 'me')))).toBeFalsy()
  expect(announced(message(record('cancel', 'canceled', 'me', 'peer')))).toBeFalsy()
  expect(announced(message(record('missed', 'missed', 'me', 'peer')))).toBeFalsy()
})

it('still says a call here that went unanswered', () => {
  expect(announced(message(record('missed', 'missed', 'peer', 'me')))).toBeTruthy()
})
