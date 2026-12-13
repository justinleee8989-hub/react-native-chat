import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react'
import { AppState } from 'react-native'
import { useOpenIM } from '../application/store'
import type { Session } from '../domain/types'
import { prepareEncryption } from './encryption-readiness-source'

export type EncryptionReadiness = 'ready' | 'setup'

const values = new Map<string, EncryptionReadiness>()
const preparing = new Map<string, Promise<EncryptionReadiness>>()
const listeners = new Set<() => void>()
// Per sign-in (the IM token), not per account: the same account signed in again on this device
// may be a device the account has not let in (removed elsewhere, or approval skipped).
const signInKey = (chatURL: string, session: Session) => JSON.stringify([chatURL, session.userID, session.imToken])

function subscribe (listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** The encryption page reports what it learned, so the row and the composer follow at once. */
export function setEncryptionReadiness (chatURL: string, session: Session, value: EncryptionReadiness) {
  const key = signInKey(chatURL, session)
  if (values.get(key) === value)
    return
  values.set(key, value)
  listeners.forEach(listener => listener())
}

/**
 * Turns encryption on for this device if it can be done without the user (see
 * `prepareEncryption`), once at a time per account, and records the result.
 */
export function ensureEncryption (session: Session, chatURL: string): Promise<EncryptionReadiness> {
  const key = signInKey(chatURL, session)
  if (values.get(key) === 'ready')
    return Promise.resolve('ready')
  let pending = preparing.get(key)
  if (!pending) {
    pending = prepareEncryption(session, chatURL)
      .then(value => {
        setEncryptionReadiness(chatURL, session, value)
        return value
      })
      .finally(() => preparing.delete(key))
    preparing.set(key, pending)
  }
  return pending
}

/**
 * Whether this device can send and read encrypted messages: undefined until known, or when it
 * could not be read (the composer then behaves as before and sending reports the reason). The
 * first use after sign-in turns encryption on when no user step is needed. 'setup' is not
 * final: a check that overlapped the first setup, or a pairing approved elsewhere, leaves it
 * stale, so every screen that shows it and every return to the app checks again.
 */
export function useEncryptionReadiness (): EncryptionReadiness | undefined {
  const { session, config, deviceApproval } = useOpenIM('session', 'config', 'deviceApproval')
  // While another account is being added the key session is that account's (see store `login`).
  const waiting = !!deviceApproval
  const key = session ? signInKey(config.chat, session) : ''
  const value = useSyncExternalStore(subscribe, () => values.get(key), () => values.get(key))
  // Read when needed: the session object may be rebuilt on every render.
  const sessionRef = useRef(session)
  useLayoutEffect(() => {
    sessionRef.current = session
  })
  useEffect(() => {
    if (!key || waiting)
      return
    const check = () => {
      const current = sessionRef.current
      if (current && values.get(key) !== 'ready')
        ensureEncryption(current, config.chat).catch(() => {})
    }
    check()
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active')
        check()
    })
    return () => subscription.remove()
  }, [config.chat, key, waiting])
  return value
}
