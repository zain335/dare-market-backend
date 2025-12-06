module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/tests'],
  testMatch: ['**/*.test.ts'],
  transform: {
    '^.+\\.tsx?$': 'ts-jest',
  },
  setupFiles: ['<rootDir>/tests/setup.ts'],
  setupFilesAfterEnv: ['<rootDir>/tests/teardown.ts'],
  moduleNameMapper: {
    '^@/(.*)$': '<rootDir>/src/$1',
  },
  // Better handling of async operations and cleanup
  detectOpenHandles: true,
  forceExit: true,
  // Set test environment
  globals: {
    'ts-jest': {
      tsconfig: 'tsconfig.json'
    }
  },
  // Increase timeout for integration tests
  testTimeout: 120000
}; 