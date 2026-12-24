import { defineConfig } from 'vitest/config';

/** Tests that need the Firestore + Auth emulators (npm run test:emulator). */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/rules/**/*.test.ts', 'tests/gifts/**/*.test.ts', 'tests/admin/**/*.test.ts'],
    testTimeout: 30000,
    hookTimeout: 60000,
    fileParallelism: false,
  },
});
