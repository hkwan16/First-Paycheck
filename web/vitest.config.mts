import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

const src = fileURLToPath(new URL('./src', import.meta.url));

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': src,
      // `server-only` throws outside a React Server Components bundle; unit
      // tests exercise those modules directly.
      'server-only': fileURLToPath(new URL('./src/test/server-only.ts', import.meta.url)),
    },
  },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
    exclude: ['node_modules/**', 'e2e/**', '.next/**'],
    setupFiles: ['./src/test/setup.ts'],
    restoreMocks: true,
    unstubEnvs: true,
    css: false,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json-summary'],
      include: ['src/**'],
      // Tests, test support, the dev-only sample screens and the generated
      // API types are not product code.
      exclude: ['src/**/*.test.*', 'src/test/**', 'src/app/dev/**', 'src/lib/api/schema.d.ts'],
      // The floor CI holds the web to (issue 306), a little under the numbers
      // docs/quality.md measured (97.6% statements, 93.8% branches); the API's
      // floor is 85% in ci.yml. A drop below fails `pnpm test:coverage`.
      thresholds: { statements: 95, branches: 90, functions: 95, lines: 95 },
    },
  },
});
