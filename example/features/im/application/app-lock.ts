import { AppState } from 'react-native'
import AsyncStorage from '@react-native-async-storage/async-storage'
import * as Crypto from 'expo-crypto'
import { movingSealedStorage } from '../infrastructure/storage/moving-sealed-storage'
import { secretStorage } from '../infrastructure/storage/sealed-storage'
import { valueStore } from '../shared/value-store'

/**
 * 隐私与安全 → 密码锁: a 4-digit code that this device asks for before showing the app. Only a
 * salted hash is kept, on this device; a forgotten code is replaced by signing in again.
 *
 * The settings and the wrong tries are kept sealed under a keychain key, and the tries survive the
 * app being closed: after 5 wrong codes every further one waits longer, 30 s doubling up to an hour
 * (FRONTEND_SECURITY_REVIEW_2026-12-24.md 中-4, 中-8).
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
const triesKey = 'openim.product.app-lock.tries'
const freeTries = 5
const firstWait = 30_000
const longestWait = 3_600_000
const lockStorage = movingSealedStorage(secretStorage, AsyncStorage)

/** How long a try waits after `failures` wrong codes in a row. */
export function waitAfter (failures: number) {
  return failures < freeTries ? 0 : Math.min(longestWait, firstWait * 2 ** (failures - freeTries))
}

let settings = null as AppLockSettings | null
let loaded = false as boolean
let locked = false as boolean
let backgroundAt = 0
let tries = 0
let waitUntil = 0
const snapshot = valueStore<{ loaded: boolean, settings: AppLockSettings | null, locked: boolean, waitUntil: number }>({ loaded, settings, locked, waitUntil })
const emit = () => snapshot.set({ loaded, settings, locked, waitUntil })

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
  const write = next ? lockStorage.setItem(storageKey, JSON.stringify(next)) : lockStorage.removeItem(storageKey)
  void write.catch(() => {})
}
function saveTries () {
  return (tries || waitUntil
    ? lockStorage.setItem(triesKey, JSON.stringify({ tries, waitUntil }))
    : lockStorage.removeItem(triesKey)).catch(() => {})
}
function parseTries (value: string | null) {
  try {
    const saved = value ? JSON.parse(value) as { tries?: unknown, waitUntil?: unknown } : {}
    tries = typeof saved.tries === 'number' && saved.tries > 0 ? Math.floor(saved.tries) : 0
    waitUntil = typeof saved.waitUntil === 'number' && saved.waitUntil > 0 ? saved.waitUntil : 0
  } catch {
    tries = 0
    waitUntil = 0
  }
}

let started = false
/** Reads the saved lock once, and locks the app when it opens with the lock on. */
export function startAppLock () {
  if (started)
    return
  started = true
  void Promise.all([
    lockStorage.getItem(storageKey).catch(() => null),
    lockStorage.getItem(triesKey).catch(() => null),
  ]).then(([value, savedTries]) => {
    settings = parse(value)
    parseTries(savedTries)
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

export const useAppLock = snapshot.useValue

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
  void saveTries()
}
export function lockAppNow () {
  if (settings) {
    locked = true
    emit()
  }
}

/**
 * Whether `code` opens the app. After 5 wrong codes in a row every try waits (`waitAfter`); the
 * count is saved before the answer, so closing the app does not start it again.
 */
export async function unlockApp (code: string) {
  if (!settings || Date.now() < waitUntil)
    return false
  if (await digest(settings.salt, code) === settings.hash) {
    tries = 0
    waitUntil = 0
    locked = false
    emit()
    void saveTries()
    return true
  }
  tries += 1
  const wait = waitAfter(tries)
  if (wait)
    waitUntil = Date.now() + wait
  await saveTries()
  emit()
  return false
}
/** Face ID or the fingerprint said it is the owner. */
export function unlockAppByBiometrics () {
  tries = 0
  waitUntil = 0
  locked = false
  emit()
  void saveTries()
}
