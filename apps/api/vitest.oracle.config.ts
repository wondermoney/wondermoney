import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

process.env.TZ = 'UTC';

// The oracle files (@tanstack/oracles). They run through the gap check, `oracle-gaps`; the
// main config's `src/**/*.{test,spec}.ts` does not match `*.oracle.ts`. Same aliases and setup.
export default defineConfig({
  resolve: {
    alias: {
      '@app': path.resolve(__dirname, 'src'),
      '@config': path.resolve(__dirname, 'src/config'),
      '@controller': path.resolve(__dirname, 'src/controller'),
      '@entity': path.resolve(__dirname, 'src/database/entity'),
      '@middleware': path.resolve(__dirname, 'src/middleware'),
      '@openapi': path.resolve(__dirname, 'src/openapi'),
      '@route': path.resolve(__dirname, 'src/routes/v1'),
      '@service': path.resolve(__dirname, 'src/services'),
      '@utils': path.resolve(__dirname, 'src/utils'),
      '@validators': path.resolve(__dirname, 'src/validators'),
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.oracle.ts'],
    setupFiles: ['./vitest.setup.ts', './src/test/setup.ts'],
  },
});
