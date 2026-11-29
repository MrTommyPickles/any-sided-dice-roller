/// <reference types="vitest/config" />
import { defineConfig } from 'vite';

export default defineConfig({
  build: { chunkSizeWarningLimit: 900 },
  test: {
    environment: 'node',
    testTimeout: 120_000,
  },
});
