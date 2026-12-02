import { jest } from '@jest/globals'

// Native image decoding is exercised on devices; component tests retain URI/cache props.
jest.mock('expo-image', () => ({ Image: jest.requireActual<typeof import('react-native')>('react-native').Image }))

// Keep the device locale deterministic without loading Expo's native host in Jest.
jest.mock('expo-localization', () => ({
  getLocales: () => [{ languageTag: 'zh-CN', languageCode: 'zh', regionCode: 'CN' }],
  useLocales: () => [{ languageTag: 'zh-CN', languageCode: 'zh', regionCode: 'CN' }],
}))

// The example resolves its own native dependency; keyboard movement is verified on devices.
jest.mock('react-native-keyboard-controller', () => require('react-native-keyboard-controller/jest'))
