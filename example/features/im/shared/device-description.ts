import { Platform } from 'react-native'
import * as Device from 'expo-device'
import { isDesktopApp } from './desktop-app'

/** What this device calls itself to the account's other devices, for "a new device is signing in". */
export interface DeviceDescription {
  model: string
  os: string
}

const browsers: [RegExp, string][] = [
  [/\bEdg\//, 'Edge'],
  [/\bFirefox\//, 'Firefox'],
  [/\bChrome\//, 'Chrome'],
  [/\bVersion\/[\d.]+.*\bSafari\//, 'Safari'],
]

/** A browser or the desktop app names itself by the app, a phone by its model. */
export function describeThisDevice (): DeviceDescription {
  // Android's osName is BASE_OS when set, which some makers fill with the whole build fingerprint
  // ("Redmi/mondrian/mondrian:14/…"): name the system instead.
  const name = Platform.OS === 'android' ? 'Android' : Device.osName
  const os = [name, Device.osVersion].filter(Boolean).join(' ')
  if (Platform.OS === 'web') {
    const agent = typeof navigator === 'undefined' ? '' : navigator.userAgent ?? ''
    const browser = isDesktopApp ? 'XIM Desktop' : browsers.find(([pattern]) => pattern.test(agent))?.[1] ?? ''
    return { model: [Device.modelName, browser].filter(Boolean).join(' '), os }
  }
  const model = Device.modelName ?? ''
  // Android models are often bare codes ("SM-S9180"): the maker reads better in front of them.
  const maker = Platform.OS === 'android' ? Device.manufacturer ?? '' : ''
  const named = maker && !model.toLowerCase().startsWith(maker.toLowerCase()) ? `${maker} ${model}` : model
  return { model: named.trim(), os }
}
