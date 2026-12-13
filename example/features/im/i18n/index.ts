import { useSyncExternalStore } from 'react'
import { AppState } from 'react-native'
import { getLocales } from 'expo-localization'
import { useLanguageChoice } from '../ui/preferences'
import { type Language, localeOf, resolveLanguage, translatorFor } from './translate'

export { isMessageKey, languageNames, localeOf, translate, translatorFor } from './translate'
export type { Language, LanguageChoice, MessageKey, Params, Translate } from './translate'

// The system's languages, read once and again when the app comes back to the front (they change
// only in the system settings). Expo's useLocales read them natively in every component that
// shows text, each with its own listener, and that showed up in the profile of opening a chat (2026-12-12).
let systemTags: string[] | undefined
const listeners = new Set<() => void>()
const readTags = () => getLocales().map(locale => locale.languageTag)
const currentTags = () => (systemTags ??= readTags())
let watching = false
function subscribeTags (listener: () => void) {
  listeners.add(listener)
  if (!watching) {
    watching = true
    AppState.addEventListener('change', state => {
      if (state !== 'active')
        return
      const next = readTags()
      if (systemTags && next.join() === systemTags.join())
        return
      systemTags = next
      listeners.forEach(notify => notify())
    })
  }
  return () => {
    listeners.delete(listener)
  }
}

/** The language the screens show now: the user's pick in 我的 → 语言, else the system's. */
export function useLanguage (): Language {
  const choice = useLanguageChoice()
  const tags = useSyncExternalStore(subscribeTags, currentTags)
  return resolveLanguage(choice, tags)
}

/** `t` for the current language; a new function only when the language changes. */
export function useT () {
  return translatorFor(useLanguage())
}

/** The current language's tag for dates and the chat library, e.g. `zh-CN`. */
export function useLocaleTag () {
  return localeOf(useLanguage())
}

/** The system's language, for code that runs outside a screen and has no user pick to hand. */
export function systemLanguage (): Language {
  return resolveLanguage('auto', currentTags())
}
