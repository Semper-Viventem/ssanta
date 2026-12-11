import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

const TEST_TIMEOUT_MS = 15_000;

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    setupFiles: ['./tests/setup.ts'],
    testTimeout: TEST_TIMEOUT_MS,
  },
});
