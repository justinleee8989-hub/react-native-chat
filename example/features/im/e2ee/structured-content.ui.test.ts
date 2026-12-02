import { expect, it } from '@jest/globals'
import { parseStructuredContent, projectStructuredContent, structuredContentOf } from './structured-content'

it('round trips native card, location and mention types with bounded authenticated fields', () => {
  const examples = [
    { contentType: 108, cardElem: { userID: 'alice', nickname: 'Alice', faceURL: 'https://images.test/alice', ex: '' } },
    { contentType: 109, locationElem: { latitude: 31, longitude: 121, description: 'Meeting point' } },
    { contentType: 106, atTextElem: { text: 'Hello Alice', atUserList: ['alice'], atUsersInfo: [{ atUserID: 'alice', groupNickname: 'Alice' }] } },
  ]
  for (const source of examples) {
    const content = structuredContentOf({ ...source, clientMsgID: 'm', sendTime: 1, status: 2 })!
    expect(projectStructuredContent(parseStructuredContent({ v: 1, ...content })!)).toEqual(source)
    expect(parseStructuredContent({ v: 1, ...content, forward: true })).toMatchObject({ forward: true })
  }
})

it('rejects malformed coordinates, local avatar URLs, duplicate mentions and unknown versions', () => {
  const invalid = [
    { v: 1, type: 'location', location: { latitude: 91, longitude: 0, description: '' } },
    { v: 1, type: 'location', location: { latitude: 0, longitude: NaN, description: '' } },
    { v: 1, type: 'card', card: { userID: 'a', nickname: 'Alice', faceURL: 'file:///secret', ex: '' } },
    { v: 1, type: 'mention', text: 'hello', mentions: [{ userID: 'a', nickname: 'Alice' }, { userID: 'a', nickname: 'Other' }] },
    { v: 1, type: 'mention', text: 'hello', mentions: [] },
    { v: 2, type: 'mention', text: 'hello', mentions: [{ userID: 'a', nickname: 'Alice' }] },
    { v: 1, type: 'mention', text: 'hello', mentions: [{ userID: 'a', nickname: 'Alice' }], forward: 'yes' },
  ]
  for (const payload of invalid)
    expect(() => parseStructuredContent(payload)).toThrow()
})
