import { defineConfig } from 'vitest/config';

// The oracle files (@tanstack/oracles). They run through the gap check, `oracle-gaps`,
// not the package's own `vitest run`, whose default include does not match `*.oracle.ts`.
export default defineConfig({
  test: { include: ['tests/**/*.oracle.ts'] },
});
