import { expect, it } from '@jest/globals'
import type { IMMessage } from '../domain/types'
import { attachReply, readReply } from '../messages/composer'
import { encryptedReplyOf, parseEncryptedReply, projectEncryptedReply } from './encrypted-reply'

const source: IMMessage = { clientMsgID: 'source', sendID: 'bob', contentType: 108, sendTime: 12, status: 2, cardElem: { userID: 'carol', nickname: 'Contact', faceURL: '', ex: '' } }
const target: IMMessage = { clientMsgID: 'reply', sendTime: 13, status: 1, contentType: 109 }

it('reduces rich reply snapshots to bounded references without media secrets or arbitrary extensions', () => {
  const message = attachReply(target, { ...source, ex: 'private', customElem: { data: 'secret', extension: '', description: '' } })
  const reply = encryptedReplyOf(message)
  expect(reply).toEqual({ id: 'source', sender: 'bob', snippet: 'Contact' })
  expect(readReply(projectEncryptedReply(target, reply))).toMatchObject({ clientMsgID: 'source', sendID: 'bob', textElem: { content: 'Contact' }, encryptedText: true })
  expect(encryptedReplyOf({ ...message, contentType: 114, quoteElem: { text: 'reply', quoteMessage: { ...source, contentType: 101, textElem: { content: 'x'.repeat(600) } } } })?.snippet).toHaveLength(512)
})

it('rejects invalid identity or oversized reply references instead of dropping the reply', () => {
  for (const value of [null, {}, { id: '', sender: 'bob', snippet: '' }, { id: 'id', sender: 'bob', snippet: 'x'.repeat(513) }])
    expect(() => parseEncryptedReply(value)).toThrow('Invalid encrypted reply')
  expect(parseEncryptedReply(undefined)).toBeUndefined()
})


it('retains a maximum Unicode sender through quote extraction and reply projection', () => {
  const sender = '\u{1f680}'.repeat(128)
  const quoted = { ...source, sendID: sender }
  const reply = encryptedReplyOf(attachReply(target, quoted))
  expect(reply?.sender).toBe(sender)
  expect(readReply(projectEncryptedReply(target, reply))?.sendID).toBe(sender)
})

it.each(['a'.repeat(129), '\u{1f680}'.repeat(129), ' bob', 'bob ', 'bob#device', 'bob:device', '\ud800'])(
  'rejects a reply sender outside certificate identity rules: %s', sender => {
    expect(() => parseEncryptedReply({ id: 'source', sender, snippet: '' })).toThrow('Invalid encrypted reply')
  }
)
