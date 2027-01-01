import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

process.env.TZ = 'UTC';

// Every oracle runs seeds of its own (`fixedSeeds`) and one the environment chooses. Without this
// default that one is random, and a run could fail on code nobody changed. To try other inputs,
// or the seed a failure names, set ORACLE_SEED. 1 to 3 would repeat the oracles' own seeds.
process.env.ORACLE_SEED ??= '4';

// The oracle files (@tanstack/oracles); the main config's `src/**/*.{test,spec}.ts` does not match
// `*.oracle.ts`. CI runs them with `pnpm test:oracles`; work on an oracle goes through the gap
// check, `pnpm oracles`. Same aliases and setup as the main config.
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
