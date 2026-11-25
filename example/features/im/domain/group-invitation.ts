/**
 * An invitation to a group, sent as a text message to someone who does not let the inviter add
 * them directly (谁能拉我进群). The app draws it as a card with a join button.
 */
export interface GroupInvitation { groupID: string, name: string }

// Wire format other clients match: never shown, never translated.
const prefix = '[XIM 入群邀请] ' // i18n-ignore

export function parseGroupInvitation (text: string): GroupInvitation | undefined {
  if (!text.startsWith(prefix))
    return
  try {
    const value = JSON.parse(text.slice(prefix.length))
    if (typeof value?.groupID === 'string' && value.groupID && typeof value.name === 'string')
      return { groupID: value.groupID, name: value.name }
  } catch { /* Ordinary messages are not group invitations. */ }
}

export function formatGroupInvitation (value: GroupInvitation) {
  return prefix + JSON.stringify({ groupID: value.groupID, name: value.name })
}
