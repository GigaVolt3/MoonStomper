import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['src/**/*.test.js'],
    setupFiles: ['./src/test/setup.js'],




    testTimeout: 20000,






    hookTimeout: 20000,



    coverage: {
      provider: 'v8',
      include: ['src/utils/*.js', 'src/database/*.js'],
    },
  },
});
