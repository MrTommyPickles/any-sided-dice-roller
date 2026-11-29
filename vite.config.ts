/// <reference types="vitest/config" />
import { defineConfig } from 'vite';

export default defineConfig({
  // Relative asset paths so the build works under a subpath (e.g. GitHub Pages /any-sided-dice-roller/).
  base: './',
  build: { chunkSizeWarningLimit: 900 },
  test: {
    environment: 'node',
    testTimeout: 120_000,
  },
});
