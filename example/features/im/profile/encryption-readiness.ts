import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react'
import { AppState } from 'react-native'
import { useOpenIM } from '../application/store'
import type { Session } from '../domain/types'
import { prepareEncryption } from './encryption-readiness-source'

export type EncryptionReadiness = 'ready' | 'setup'

const values = new Map<string, EncryptionReadiness>()
const preparing = new Map<string, Promise<EncryptionReadiness>>()
const listeners = new Set<() => void>()
const accountKey = (chatURL: string, userID: string) => JSON.stringify([chatURL, userID])

function subscribe (listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** The encryption page reports what it learned, so the row and the composer follow at once. */
export function setEncryptionReadiness (chatURL: string, userID: string, value: EncryptionReadiness) {
  const key = accountKey(chatURL, userID)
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
  const key = accountKey(chatURL, session.userID)
  if (values.get(key) === 'ready')
    return Promise.resolve('ready')
  let pending = preparing.get(key)
  if (!pending) {
    pending = prepareEncryption(session, chatURL)
      .then(value => {
        setEncryptionReadiness(chatURL, session.userID, value)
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
  const { session, config } = useOpenIM()
  const key = session ? accountKey(config.chat, session.userID) : ''
  const value = useSyncExternalStore(subscribe, () => values.get(key), () => values.get(key))
  // Read when needed: the session object may be rebuilt on every render.
  const sessionRef = useRef(session)
  useLayoutEffect(() => {
    sessionRef.current = session
  })
  useEffect(() => {
    if (!key)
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
  }, [config.chat, key])
  return value
}
