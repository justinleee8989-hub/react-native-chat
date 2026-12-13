import type { Translate } from '../i18n/translate.ts'

// One formatter per locale and style, made once: every message row formats its time, and building
// a new Intl.DateTimeFormat each time showed up in the profile of opening a chat (Xiaomi, 2026-12-12).
const formatters = new Map<string, Intl.DateTimeFormat>()
const formatter = (locale: string, options: Intl.DateTimeFormatOptions) => {
  const key = `${locale}|${JSON.stringify(options)}`
  let found = formatters.get(key)
  if (!found) {
    found = new Intl.DateTimeFormat(locale, options)
    formatters.set(key, found)
  }
  return found
}
const clock = (date: Date, locale: string) =>
  formatter(locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(date)

/** A list's time: the time today, then 昨天, a weekday within the week, else the day (3/12). */
export function shortTime (time: number, tr: Translate, now = Date.now()) {
  const date = new Date(time), today = new Date(now)
  if (!Number.isFinite(date.getTime()))
    return ''
  if (date.toDateString() === today.toDateString())
    return clock(date, tr.locale)
  if (date.toDateString() === new Date(now - 86400000).toDateString())
    return tr('time.yesterday')
  if (now - time < 6 * 86400000)
    return formatter(tr.locale, { weekday: 'short' }).format(date)
  return formatter(tr.locale, { month: 'numeric', day: 'numeric' }).format(date)
}
export function groupReadCount (message: unknown, authoritativeCount?: number): number | undefined {
  if (typeof authoritativeCount === 'number' && Number.isSafeInteger(authoritativeCount) && authoritativeCount >= 0)
    return authoritativeCount
  if (!message || typeof message !== 'object')
    return undefined
  const info = (message as { attachedInfoElem?: { groupHasReadInfo?: { hasReadCount?: number } } }).attachedInfoElem?.groupHasReadInfo?.hasReadCount
  return typeof info === 'number' && Number.isSafeInteger(info) && info >= 0 ? info : undefined
}

/** A message's time: the time today, 昨天 and the time, else the day and the time (3月12日 09:05). */
export function messageTimestamp (date: Date, tr: Translate, now = Date.now()) {
  if (!Number.isFinite(date.getTime()))
    return ''
  const time = clock(date, tr.locale)
  const today = new Date(now)
  const yesterday = new Date(now)
  yesterday.setDate(yesterday.getDate() - 1)
  if (date.toDateString() === today.toDateString())
    return time
  if (date.toDateString() === yesterday.toDateString())
    return tr('time.yesterdayAt', { time })
  return `${formatter(tr.locale, { month: 'long', day: 'numeric' }).format(date)} ${time}`
}

/** 最后在线时间 in words: 在线, minutes ago, the time, or only roughly when that is all that is shown. */
export function lastSeenText (seen: { online: boolean, lastSeen: number, recently?: 'recently' | 'week' | 'month' | 'long' }, tr: Translate, now = Date.now()) {
  if (seen.recently)
    return tr(seen.recently === 'recently' ? 'lastSeen.recently' : seen.recently === 'week' ? 'lastSeen.week' : seen.recently === 'month' ? 'lastSeen.month' : 'lastSeen.long')
  if (seen.online)
    return tr('lastSeen.online')
  if (!seen.lastSeen)
    return tr('lastSeen.long')
  const minutes = Math.floor((now - seen.lastSeen) / 60000)
  if (minutes < 1)
    return tr('lastSeen.justNow')
  if (minutes < 60)
    return tr('lastSeen.minutes', { count: minutes })
  return tr('lastSeen.at', { time: messageTimestamp(new Date(seen.lastSeen), tr, now) })
}
