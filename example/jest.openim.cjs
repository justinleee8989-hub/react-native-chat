module.exports = {
  ...require('../jest.config.cjs'),
  rootDir: '..',
  setupFilesAfterEnv: [...require('../jest.config.cjs').setupFilesAfterEnv, '<rootDir>/example/jest.setup.ts'],
  modulePathIgnorePatterns: [],
  testMatch: ['<rootDir>/example/features/im/**/*.ui.test.ts?(x)'],
  moduleNameMapper: {
    '^react$': '<rootDir>/node_modules/react',
    '^react-native$': '<rootDir>/node_modules/react-native',
    '^@/(.*)$': '<rootDir>/example/$1',
  },
}
