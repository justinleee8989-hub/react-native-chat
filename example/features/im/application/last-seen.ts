import { useEffect, useState } from 'react'
import { fetchLastSeen, type LastSeen } from '../infrastructure/openim/account-settings-api'
import { useOpenIM } from './store'

/** Asked again this often while a chat or profile with the user is open. */
const refreshEvery = 60000
// The last answer for each viewer and user, so a page opens with it instead of a blank line.
const known = new Map<string, LastSeen>()

/** When another user was last online, as far as they let this user see; kept fresh while shown. */
export function useLastSeen (userID: string | undefined) {
  const { session, config } = useOpenIM()
  const key = session && userID ? `${session.userID}:${userID}` : ''
  const [value, setValue] = useState<{ key: string, seen: LastSeen }>()
  useEffect(() => {
    if (!session || !userID || userID === session.userID)
      return
    let live = true
    const load = () => {
      fetchLastSeen(session, config.chat, [userID]).then(([seen]) => {
        if (!seen)
          return
        known.set(`${session.userID}:${userID}`, seen)
        if (live)
          setValue({ key: `${session.userID}:${userID}`, seen })
      }, () => { /* Said again on the next try; the line keeps what it had. */ })
    }
    load()
    const timer = setInterval(load, refreshEvery)
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [session, config.chat, userID])
  if (!key)
    return undefined
  return value?.key === key ? value.seen : known.get(key)
}
