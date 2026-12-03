import { expect, it } from '@jest/globals'
import { forwardOrigin } from '../domain/forward-origin'
import type { IMMessage } from '../domain/types'
import { parseEncryptedContent } from './message-content'
import { parseMessageControl } from './message-control'
import { applyEncryptedControls, projectEncryptedContent, refreshEncryptedReplies, replaceEncryptedContent } from './message-projection'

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

const control = (id: string, content: { type: 'edit', target: string, text: string } | { type: 'revoke', target: string }, sendID = 'alice', sendTime = 5) =>
  projectEncryptedContent({ ...source, clientMsgID: id, sendID, sendTime, seq: 20, contentType: 110 }, content, 'bob')

it('reads an edit or revocation as a control, with what it did for the chat list', () => {
  expect(control('e', { type: 'edit', target: 'source', text: 'new' })).toMatchObject({ contentType: 101, textElem: { content: 'new' },
    encryptedControl: { target: 'source', type: 'edit', text: 'new', at: 5 } })
  expect(control('r', { type: 'revoke', target: 'source' })).toMatchObject({ contentType: 2101, encryptedControl: { target: 'source', type: 'revoke', at: 5 } })
})

it('applies only the author\'s controls: the latest edit, and a revocation over any edit', () => {
  const edited = applyEncryptedControls(source, [control('e1', { type: 'edit', target: 'source', text: 'one' }, 'alice', 5),
    control('e2', { type: 'edit', target: 'source', text: 'two' }, 'alice', 9), control('x', { type: 'edit', target: 'source', text: 'forged' }, 'mallory', 20)], 'bob')
  expect(edited).toMatchObject({ clientMsgID: 'source', sendTime: 1, seq: 10, textElem: { content: 'two' }, projection: { editedAt: 9 } })
  expect(applyEncryptedControls(source, [control('x', { type: 'revoke', target: 'source' }, 'mallory')], 'bob')).toBe(source)
  const revoked = applyEncryptedControls(source, [control('e2', { type: 'edit', target: 'source', text: 'two' }, 'alice', 9),
    control('r', { type: 'revoke', target: 'source' }, 'alice', 6)], 'bob')
  expect(revoked).toMatchObject({ contentType: 2101, sendTime: 1, notificationElem: { detail: JSON.stringify({ revokedBySelf: false }) } })
  expect(revoked.textElem).toBeUndefined()
  const quote: IMMessage = { ...source, contentType: 114, quoteElem: { text: 'old', quoteMessage: { ...source, clientMsgID: 'q' } } }
  expect(applyEncryptedControls(quote, [control('e', { type: 'edit', target: 'source', text: 'new' })], 'bob').quoteElem).toMatchObject({ text: 'new', quoteMessage: { clientMsgID: 'q' } })
})

it('keeps a saved copy\'s origin, which travels inside the encrypted body', () => {
  const content = parseEncryptedContent({ v: 1, id: 'source', type: 'forward', text: 'hi', origin: { userID: 'carol', name: 'Carol' }, ts: 1 })
  const projected = projectEncryptedContent({ ...source, ex: '{"forwardedFrom":{"userID":"x","name":"Server"}}' }, content, 'alice')
  expect(forwardOrigin(projected)).toBe('Carol')
  expect(forwardOrigin(projectEncryptedContent({ ...source, ex: '{"forwardedFrom":{"userID":"x","name":"Server"}}' }, { type: 'text', text: 'hi' }, 'alice'))).toBeUndefined()
  expect(() => parseEncryptedContent({ v: 1, id: 'source', type: 'text', text: 'hi', origin: { userID: 'carol' }, ts: 1 })).toThrow('Invalid encrypted forward origin')
})
