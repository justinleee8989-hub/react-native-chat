const base = require('./jest.config.cjs')

module.exports = {
  ...base,
  rootDir: __dirname,
  modulePathIgnorePatterns: [],
  testMatch: ['<rootDir>/example/features/im/**/*.ui.test.ts?(x)'],
  moduleNameMapper: {
    '^react$': '<rootDir>/node_modules/react',
    // Keep the example's nested copy on the same native mock as the library.
    '^react-native-keyboard-controller$': '<rootDir>/node_modules/react-native-keyboard-controller',
    '^@/(.*)$': '<rootDir>/example/$1',
    '^expo-localization$': '<rootDir>/example/features/im/i18n/expo-localization.jest.ts',
    '^expo-image$': '<rootDir>/example/features/im/ui/expo-image.jest.tsx',
    '^react-native-gesture-handler/ReanimatedSwipeable$': '<rootDir>/example/features/im/ui/reanimated-swipeable.jest.tsx',
  },
}
