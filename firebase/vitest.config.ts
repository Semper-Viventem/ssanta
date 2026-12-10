import { defineConfig } from 'vitest/config';

const EMULATOR_TEST_TIMEOUT_MS = 20_000;
const EMULATOR_HOOK_TIMEOUT_MS = 20_000;

export default defineConfig({
  test: {
    environment: 'node',
    testTimeout: EMULATOR_TEST_TIMEOUT_MS,
    hookTimeout: EMULATOR_HOOK_TIMEOUT_MS,
  },
});
