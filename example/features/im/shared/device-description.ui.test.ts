import { Platform } from 'react-native'
import { afterEach, expect, it, jest } from '@jest/globals'

const mockDevice: Record<string, string | null> = {}
jest.mock('expo-device', () => Object.defineProperties({ __esModule: true }, Object.fromEntries(
  ['osName', 'osVersion', 'modelName', 'manufacturer'].map(key => [key, { enumerable: true, get: () => mockDevice[key] }]))))
jest.mock('./desktop-app', () => ({ isDesktopApp: false }))

const describe = () => (require('./device-description') as typeof import('./device-description')).describeThisDevice()
const original = Platform.OS

afterEach(() => {
  Platform.OS = original
  for (const key of Object.keys(mockDevice))
    delete mockDevice[key]
})

it('names Android by its version, not the build fingerprint a maker puts in BASE_OS', () => {
  Platform.OS = 'android'
  Object.assign(mockDevice, { osName: 'Redmi/mondrian/mondrian:14/UKQ1.230804.001/V816.0.5.0.UMNCNXM:user/release-keys', osVersion: '14', modelName: '23013RK75C', manufacturer: 'Xiaomi' })
  expect(describe()).toEqual({ model: 'Xiaomi 23013RK75C', os: 'Android 14' })
})

it('keeps the system name iOS gives', () => {
  Platform.OS = 'ios'
  Object.assign(mockDevice, { osName: 'iOS', osVersion: '27.2.1', modelName: 'iPhone 15' })
  expect(describe()).toEqual({ model: 'iPhone 15', os: 'iOS 27.2.1' })
})
