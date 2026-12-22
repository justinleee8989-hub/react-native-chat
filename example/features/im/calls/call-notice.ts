/**
 * The chat server's online-only word that a call changed (chat: internal/api/chat/rtc_notice.go):
 * a one-to-one call ringing, answered or over, or a group call over. It says which call, never
 * how it stands for this device: the authority is asked, as on any check.
 */
export interface CallNotice { room: string, status: string, groupID?: string }

const ROOM = /^imcall-[a-f0-9-]{36}$/

/** The notice in an `rtc_call` business message, whatever shape the SDK hands it in. */
export function callNotice (data: unknown): CallNotice | undefined {
  try {
    const message = (typeof data === 'string' ? JSON.parse(data) : data) as { key?: unknown, data?: unknown } | null
    if (!message || message.key !== 'rtc_call')
      return undefined
    const notice = (typeof message.data === 'string' ? JSON.parse(message.data) : message.data) as Record<string, unknown> | null
    if (typeof notice?.room !== 'string' || !ROOM.test(notice.room) || typeof notice.status !== 'string')
      return undefined
    return { room: notice.room, status: notice.status, ...(typeof notice.groupID === 'string' && notice.groupID ? { groupID: notice.groupID } : {}) }
  } catch {
    return undefined
  }
}
