/** Go/OpenIM sorts valid UTF-8 IDs by bytes, equivalent to Unicode scalar
 * order. JavaScript's default UTF-16 sort differs for supplementary characters.
 * Keep the original IDs intact, including underscores and normalization form.
 */
export function directConversationID (first: string, second: string): string {
  const left = Array.from(first, character => character.codePointAt(0)!)
  const right = Array.from(second, character => character.codePointAt(0)!)
  let order = left.length - right.length
  for (let index = 0; index < Math.min(left.length, right.length); index++) {
    const difference = left[index] - right[index]
    if (difference) {
      order = difference
      break
    }
  }
  return order <= 0 ? `si_${first}_${second}` : `si_${second}_${first}`
}

/**
 * What the SDK looks one conversation up by: the group, or the other user of a direct chat with
 * `self`. User IDs may hold underscores, so a direct chat's peer is accepted only when it rebuilds
 * the same ID. Anything else (another user's chat, a notification conversation) has none.
 */
export function conversationSource (conversationID: string, self: string): { sourceID: string, sessionType: 1 | 3 } | undefined {
  if (conversationID.startsWith('sg_') && conversationID.length > 3)
    return { sourceID: conversationID.slice(3), sessionType: 3 }
  if (!conversationID.startsWith('si_') || !self)
    return undefined
  const rest = conversationID.slice(3)
  const peers = [
    rest.startsWith(`${self}_`) ? rest.slice(self.length + 1) : '',
    rest.endsWith(`_${self}`) ? rest.slice(0, -self.length - 1) : '',
  ]
  const peer = peers.find(value => value && directConversationID(self, value) === conversationID)
  return peer ? { sourceID: peer, sessionType: 1 } : undefined
}

/**
 * The chat a message belongs to, seen by `self`: its group, or the direct chat with the other user.
 * A direct message `self` neither sent nor received has none.
 */
export function messageConversationID (message: { groupID?: string, sendID?: string, recvID?: string }, self: string): string | undefined {
  if (message.groupID)
    return `sg_${message.groupID}`
  const peer = message.sendID === self ? message.recvID : message.recvID === self ? message.sendID : undefined
  return self && peer ? directConversationID(self, peer) : undefined
}
