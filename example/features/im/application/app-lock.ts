import { useSyncExternalStore } from 'react'
import { AppState } from 'react-native'
import AsyncStorage from '@react-native-async-storage/async-storage'
import * as Crypto from 'expo-crypto'

/**
 * 隐私与安全 → 密码锁: a 4-digit code that this device asks for before showing the app. Only a
 * salted hash is kept, on this device; a forgotten code is replaced by signing in again.
 */
export interface AppLockSettings {
  hash: string
  salt: string
  biometrics: boolean
  /** Seconds in the background after which the app locks; 0 locks every time it leaves. */
  autoLock: number
}
export const autoLockChoices = [0, 60, 300, 3600] as const
export const appLockCodeLength = 4
const storageKey = 'openim.product.app-lock'
const maxTries = 5
const waitAfterTries = 30_000

let settings = null as AppLockSettings | null
let loaded = false as boolean
let locked = false as boolean
let backgroundAt = 0
let tries = 0
let waitUntil = 0
let snapshot: { loaded: boolean, settings: AppLockSettings | null, locked: boolean, waitUntil: number } = { loaded, settings, locked, waitUntil }
const listeners = new Set<() => void>()
const emit = () => {
  snapshot = { loaded, settings, locked, waitUntil }
  listeners.forEach(listener => listener())
}
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function parse (value: string | null): AppLockSettings | null {
  try {
    const saved = value ? JSON.parse(value) as Partial<AppLockSettings> : undefined
    if (!saved?.hash || !saved.salt)
      return null
    return {
      hash: saved.hash,
      salt: saved.salt,
      biometrics: saved.biometrics !== false,
      autoLock: autoLockChoices.includes(saved.autoLock as typeof autoLockChoices[number]) ? saved.autoLock! : 60,
    }
  } catch {
    return null
  }
}
const digest = (salt: string, code: string) => Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, `${salt}:${code}`)
function save (next: AppLockSettings | null) {
  settings = next
  emit()
  const write = next ? AsyncStorage.setItem(storageKey, JSON.stringify(next)) : AsyncStorage.removeItem(storageKey)
  void write.catch(() => {})
}

let started = false
/** Reads the saved lock once, and locks the app when it opens with the lock on. */
export function startAppLock () {
  if (started)
    return
  started = true
  void AsyncStorage.getItem(storageKey).catch(() => null).then(value => {
    settings = parse(value)
    locked = !!settings
    loaded = true
    emit()
  })
  AppState.addEventListener('change', state => {
    if (!settings)
      return
    if (state === 'background') {
      backgroundAt = Date.now()
    } else if (state === 'active' && backgroundAt) {
      if (!locked && Date.now() - backgroundAt >= settings.autoLock * 1000) {
        locked = true
        emit()
      }
      backgroundAt = 0
    }
  })
}

export function useAppLock () {
  return useSyncExternalStore(subscribe, () => snapshot, () => snapshot)
}

export async function setAppLockCode (code: string) {
  const salt = Crypto.randomUUID()
  const hash = await digest(salt, code)
  save({ biometrics: true, autoLock: 60, ...settings, hash, salt })
}
export function setAppLockBiometrics (biometrics: boolean) {
  if (settings)
    save({ ...settings, biometrics })
}
export function setAppLockAuto (autoLock: number) {
  if (settings)
    save({ ...settings, autoLock })
}
export function turnOffAppLock () {
  locked = false
  tries = 0
  waitUntil = 0
  save(null)
}
export function lockAppNow () {
  if (settings) {
    locked = true
    emit()
  }
}

/** Whether `code` opens the app. After 5 wrong codes in a row, every try waits 30 seconds. */
export async function unlockApp (code: string) {
  if (!settings || Date.now() < waitUntil)
    return false
  if (await digest(settings.salt, code) === settings.hash) {
    tries = 0
    locked = false
    emit()
    return true
  }
  tries += 1
  if (tries >= maxTries) {
    tries = 0
    waitUntil = Date.now() + waitAfterTries
    emit()
  }
  return false
}
/** Face ID or the fingerprint said it is the owner. */
export function unlockAppByBiometrics () {
  tries = 0
  locked = false
  emit()
}
