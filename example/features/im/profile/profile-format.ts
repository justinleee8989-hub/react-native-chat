import { audiences, type Audience, type AutoDelete, type Gender } from '../domain/account-profile'
import type { MessageKey, Translate } from '../i18n'
import { birthdayParts } from '../ui/BirthdayPicker'

export function audienceLabel (value: Audience): MessageKey {
  return value === audiences.everyone ? 'privacy.everyone' : value === audiences.friends ? 'privacy.friends' : 'privacy.nobody'
}

const autoDeleteLabels: Record<AutoDelete, MessageKey> = {
  0: 'autoDelete.off',
  86400: 'autoDelete.day',
  604800: 'autoDelete.week',
  2592000: 'autoDelete.month',
}

/** An auto-delete time in words; any other number of seconds reads as off. */
export function autoDeleteLabel (seconds: number): MessageKey {
  return autoDeleteLabels[seconds as AutoDelete] || 'autoDelete.off'
}

export function genderLabel (value: Gender): MessageKey {
  return value === 1 ? 'profile.male' : value === 2 ? 'profile.female' : 'profile.genderHidden'
}

/** A birthday in words; others see only the month and day. */
export function birthdayText (millis: number, tr: Translate, withYear: boolean) {
  const { year, month, day } = birthdayParts(millis)
  return withYear ? tr('profile.birthdayFull', { year, month, day }) : tr('profile.birthdayShort', { month, day })
}
