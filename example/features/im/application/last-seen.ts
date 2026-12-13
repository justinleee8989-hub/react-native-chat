import { useEffect, useState } from 'react'
import { fetchLastSeen, type LastSeen } from '../infrastructure/openim/account-settings-api'
import { useOpenIM } from './store'

/** Asked again this often while a chat or profile with the user is open. */
const refreshEvery = 60000
// The last answer for each viewer and user, and when it came: a page opens with it while it is
// recent, instead of a blank line.
const known = new Map<string, { seen: LastSeen, at: number }>()
/** An older answer is not shown: it said 34 分钟前在线 for a moment when the user was online now. */
const keptFor = 20000

/** When another user was last online, as far as they let this user see; kept fresh while shown. */
export function useLastSeen (userID: string | undefined): LastSeen | null | undefined {
  const { session, config } = useOpenIM('session', 'config')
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
        known.set(`${session.userID}:${userID}`, { seen, at: Date.now() })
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
  if (value?.key === key)
    return value.seen
  const kept = known.get(key)
  // null: asked, not answered yet. The page keeps the line's place empty meanwhile.
  return kept && Date.now() - kept.at < keptFor ? kept.seen : null
}
