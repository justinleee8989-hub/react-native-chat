import { useCallback, useEffect, useRef, useState } from 'react'
import { contactDirectoryEvents, directory, groupDirectoryEvents, subscribeDirectory } from '../application/directory'
import { profile } from '../application/profile'
import type { Conversation } from '../domain/types'
import type { MessageKey } from '../i18n'
import { ProductError } from '../shared/product-error.ts'

const accessEvents = [...new Set([...groupDirectoryEvents, ...contactDirectoryEvents, 'onBlackAdded', 'onBlackDeleted'])]
/**
 * Why sending (or calling) here is refused, to say to the user. Offline, an access that is still
 * syncing or could not be confirmed is only the connection: it is said as that, not as a retry that
 * cannot work yet. A refusal the server gave before (禁言, 黑名单) is said as it is.
 */
export function accessRefusal (notice: MessageKey | '', error: unknown, offline: boolean) {
  if (offline && (!notice || notice === 'access.syncing' || notice === 'access.unconfirmed'))
    return new ProductError('status.offline')
  return error || new ProductError(notice || 'error.generic')
}
export function useConversationAccess (conversation: Conversation | undefined, userID: string) {
  // `notice`: why this user cannot send here, as a text's key; `error`: a failure to check, put into words by the screen.
  // `friend`: in a single chat, whether the peer is this user's friend (undefined until known).
  // Only friends message each other (OpenIM friendVerify): sending, editing and revoking.
  const [state, setState] = useState<{ notice: MessageKey | '', count?: number, friend?: boolean, error: unknown }>({ notice: 'access.syncing', error: '' })
  const revision = useRef(0)
  const alive = useRef(false)
  const groupID = conversation?.groupID
  const peer = conversation?.userID
  const refresh = useCallback(async () => {
    const version = ++revision.current
    try {
      let notice: MessageKey | '' = '', count: number | undefined, friend: boolean | undefined
      if (groupID) {
        const [group, self] = await Promise.all([directory.group(groupID), directory.member(groupID, userID)])
        count = group?.memberCount
        if (group?.status === 2)
          notice = 'access.groupDismissed'
        else if (!group)
          notice = 'access.groupMissing'
        else if (group.status !== undefined && group.status !== 0 && group.status !== 3)
          notice = 'access.groupUnavailable'
        else if (!self)
          notice = 'access.notMember'
        else if (group.status === 3 && (self.roleLevel || 0) < 60)
          notice = 'access.allMuted'
        else if ((self?.muteEndTime || 0) / ((self?.muteEndTime || 0) > 100000000000 ? 1000 : 1) > Date.now() / 1000)
          notice = 'access.youMuted'
      } else if (peer) {
        const [blocked, person] = await Promise.all([profile.blacklist(), peer === userID ? undefined : profile.person(peer)])
        // The chat with oneself (收藏夹) has no peer to be friends with.
        friend = peer === userID || !!person?.isFriend
        if (blocked.some(item => item.userID === peer))
          notice = 'access.blocked'
        else if (!friend)
          notice = 'serverError.1303'
      }
      if (alive.current && version === revision.current)
        setState({ notice, count, friend, error: '' })
    } catch (failure) {
      // A re-check that fails keeps the last answer: access confirmed once stays open (the server
      // still refuses a send it should), so a poor network does not lock a chat that worked.
      if (alive.current && version === revision.current)
        setState(previous => previous.notice === '' ? previous : { ...previous, notice: previous.notice !== 'access.syncing' ? previous.notice : 'access.unconfirmed', error: failure || new ProductError('error.generic') })
    }
  }, [groupID, peer, userID])
  useEffect(() => {
    alive.current = true
    void refresh()
    const unsubscribe = subscribeDirectory(accessEvents, () => {
      void refresh()
    }, groupID)
    const timer = setInterval(() => {
      void refresh()
    }, 30000)
    return () => {
      alive.current = false; revision.current += 1; unsubscribe(); clearInterval(timer)
    }
  }, [refresh, groupID])
  return { ...state, refresh }
}
