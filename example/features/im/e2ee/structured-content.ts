import type { ContactCard, IMMessage, LocationInput } from '../domain/types'

export type StructuredContent = (
  | { type: 'card', card: ContactCard }
  | { type: 'location', location: LocationInput }
  | { type: 'mention', text: string, mentions: { userID: string, nickname: string }[] }
) & { forward?: true }

const string = (value: unknown, limit: number): value is string => typeof value === 'string' && value.length <= limit
const id = (value: unknown): value is string => string(value, 128) && !!value && value.trim() === value && !/[:#]/.test(value)

export function parseStructuredContent (payload: unknown): StructuredContent | undefined {
  const content = parseStructuredBody(payload)
  if (!content)
    return
  const forwarded = (payload as { forward?: unknown }).forward
  if (forwarded !== undefined && forwarded !== true)
    throw new Error('Invalid encrypted forward marker')
  return forwarded ? { ...content, forward: true } : content
}

function parseStructuredBody (payload: unknown): StructuredContent | undefined {
  if (!payload || typeof payload !== 'object' || !('type' in payload))
    return
  if (payload.type !== 'card' && payload.type !== 'location' && payload.type !== 'mention')
    return
  if (!('v' in payload) || payload.v !== 1)
    throw new Error('Invalid encrypted structured payload')
  if (payload.type === 'card' && 'card' in payload && payload.card && typeof payload.card === 'object') {
    const card = payload.card as Partial<ContactCard>
    if (id(card.userID) && string(card.nickname, 256) && string(card.faceURL, 4096) && (!card.faceURL || /^https?:\/\/[^\s]+$/.test(card.faceURL)) && string(card.ex, 8192))
      return { type: 'card', card: { userID: card.userID, nickname: card.nickname, faceURL: card.faceURL, ex: card.ex } }
  }
  if (payload.type === 'location' && 'location' in payload && payload.location && typeof payload.location === 'object') {
    const location = payload.location as Partial<LocationInput>
    if (typeof location.latitude === 'number' && Number.isFinite(location.latitude) && Math.abs(location.latitude) <= 90
      && typeof location.longitude === 'number' && Number.isFinite(location.longitude) && Math.abs(location.longitude) <= 180 && string(location.description, 8192))
      return { type: 'location', location: { latitude: location.latitude, longitude: location.longitude, description: location.description } }
  }
  if (payload.type === 'mention' && 'text' in payload && string(payload.text, 65536) && 'mentions' in payload && Array.isArray(payload.mentions)
    && payload.mentions.length > 0 && payload.mentions.length <= 100) {
    const seen = new Set<string>()
    const mentions = payload.mentions.map(member => {
      if (!member || !id(member.userID) || !string(member.nickname, 256) || seen.has(member.userID))
        throw new Error('Invalid encrypted mention identity')
      seen.add(member.userID)
      return { userID: member.userID, nickname: member.nickname }
    })
    return { type: 'mention', text: payload.text, mentions }
  }
  throw new Error('Invalid encrypted structured payload')
}

export function structuredContentOf (message: IMMessage): StructuredContent | undefined {
  if (message.contentType === 108)
    return parseStructuredContent({ v: 1, type: 'card', card: message.cardElem })
  if (message.contentType === 109)
    return parseStructuredContent({ v: 1, type: 'location', location: message.locationElem })
  if (message.contentType === 106)
    return parseStructuredContent({ v: 1, type: 'mention', text: message.atTextElem?.text,
      mentions: message.atTextElem?.atUserList.map(userID => ({ userID, nickname: message.atTextElem?.atUsersInfo?.find(info => info.atUserID === userID)?.groupNickname || userID })) })
}

export function projectStructuredContent (content: StructuredContent): Pick<IMMessage, 'contentType' | 'cardElem' | 'locationElem' | 'atTextElem'> {
  switch (content.type) {
    case 'card': return { contentType: 108, cardElem: content.card }
    case 'location': return { contentType: 109, locationElem: content.location }
    case 'mention': return { contentType: 106, atTextElem: { text: content.text, atUserList: content.mentions.map(member => member.userID), atUsersInfo: content.mentions.map(member => ({ atUserID: member.userID, groupNickname: member.nickname })) } }
  }
}
