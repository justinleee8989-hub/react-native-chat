import { expect, it } from '@jest/globals'
import type { IMMessage } from '../domain/types'
import { parseMessageControl } from './message-control'
import { projectEncryptedContent, refreshEncryptedReplies, replaceEncryptedContent } from './message-projection'

const source: IMMessage = { clientMsgID: 'source', sendID: 'alice', recvID: 'bob', sendTime: 1, seq: 10, contentType: 101, status: 2, encryptedText: true, textElem: { content: 'old' } }

it('updates only message content without moving its position or copying the control sender', () => {
  const replacement = projectEncryptedContent({ ...source, sendTime: 100, sendID: 'untrusted-metadata' }, { type: 'text', text: 'new', editedAt: 99 }, 'alice')
  const changed = replaceEncryptedContent(source, replacement)
  expect(changed).toMatchObject({ clientMsgID: 'source', sendID: 'alice', sendTime: 1, seq: 10, textElem: { content: 'new' }, projection: { editedAt: 99 } })
  const reply: IMMessage = { ...source, clientMsgID: 'reply', contentType: 114, quoteElem: { text: 'answer', quoteMessage: source } }
  const refreshed = refreshEncryptedReplies([changed, reply])
  expect(refreshed[1].quoteElem?.quoteMessage.textElem?.content).toBe('new')
  const revoked = replaceEncryptedContent(changed, projectEncryptedContent(source, { type: 'revoked' }, 'alice'))
  expect(revoked.textElem).toBeUndefined()
  expect(refreshEncryptedReplies([revoked, reply])[1].quoteElem?.quoteMessage.contentType).toBe(2101)
})

it('validates control target and text before enqueuing, without treating unrelated content as a control', () => {
  expect(parseMessageControl({ v: 1, type: 'edit', target: 'source', text: 'new' })).toEqual({ type: 'edit', target: 'source', text: 'new' })
  expect(parseMessageControl({ v: 1, type: 'text', text: 'plain' })).toBeUndefined()
  for (const value of [{ v: 2, type: 'revoke', target: 'source' }, { v: 1, type: 'edit', target: 'source', text: '' }, { v: 1, type: 'revoke', target: '' }])
    expect(() => parseMessageControl(value)).toThrow()
})
