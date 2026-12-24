import { calls } from '../application/store'

/**
 * How long a call answered outside the app waits to be listed: the app may have just started for
 * it, from a locked phone, and signs in and asks the server first.
 */
const ANSWER_WAIT = 30000

/**
 * Answers the call ringing in `room` once it is listed here, if it is within `ANSWER_WAIT`: the
 * user answered it outside the app (a notification's 接听, the system's call banner), which may
 * have just started for it.
 */
export function acceptWhenListed (room: string) {
  let over = false
  const finish = () => {
    over = true
    unsubscribe()
    clearTimeout(timer)
  }
  const check = () => {
    const call = calls.snapshot().active
    if (over || call?.room !== room || call.phase !== 'incoming')
      return
    finish()
    void calls.accept().catch(() => {})
  }
  const unsubscribe = calls.subscribe(check)
  const timer = setTimeout(finish, ANSWER_WAIT)
  calls.recheck()
  check()
}
