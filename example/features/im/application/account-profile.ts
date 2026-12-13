import type { AccountProfile, AccountProfilePatch } from '../domain/account-profile'
import type { Session } from '../domain/types'
import * as api from '../infrastructure/openim/account-profile-api'
import { storage } from '../infrastructure/storage/storage'
import { rememberedValue } from '../shared/remembered'
import { useRememberedLoad } from '../shared/useRemembered'

export { fetchPublicProfiles } from '../infrastructure/openim/account-profile-api'

/**
 * The account's settings on the chat server (bio, birthday, gender, privacy choices, auto-delete,
 * two-step) as last read or changed here, saved on the device. Every page of them (个人资料, 隐私与
 * 安全 and each choice, 自动删除) waited for the server: about 1s on each visit, and offline the
 * values never came (2026-12-12). They open on these and refresh.
 */
const kept = rememberedValue<AccountProfile>({ name: 'account-profile', storage })
const accountOf = (session: Session) => `${session.userID}:${session.imToken}`

export async function fetchAccountProfile (session: Session, baseURL: string, request?: typeof fetch) {
  const value = await api.fetchAccountProfile(session, baseURL, request)
  kept.set(accountOf(session), value)
  return value
}

export async function updateAccountProfile (session: Session, baseURL: string, patch: AccountProfilePatch, request?: typeof fetch) {
  await api.updateAccountProfile(session, baseURL, patch, request)
  const last = kept.get(accountOf(session))
  if (last)
    kept.set(accountOf(session), { ...last, ...patch })
}

/** The settings last read or changed, if memory has them. */
export function keptAccountProfile (session: Session) {
  return kept.get(accountOf(session))
}

/** The same read from the device when memory had none at mount (the first visit after a cold
 * start): `apply` gets it. */
export function useKeptAccountProfile (session: Session, apply: (value: AccountProfile) => void) {
  useRememberedLoad(kept, accountOf(session), apply)
}
