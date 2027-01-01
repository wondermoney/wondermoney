import { defineConfig } from 'vitest/config';

// Every oracle runs seeds of its own (`fixedSeeds`) and one the environment chooses. Without this
// default that one is random, and a run could fail on code nobody changed. To try other inputs,
// or the seed a failure names, set ORACLE_SEED. 1 to 3 would repeat the oracles' own seeds.
process.env.ORACLE_SEED ??= '4';

// The oracle files (@tanstack/oracles); the package's own `vitest run` does not match `*.oracle.ts`.
// CI runs them with `pnpm test:oracles`; work on an oracle goes through the gap check, `pnpm oracles`.
export default defineConfig({
  test: { include: ['tests/**/*.oracle.ts'] },
});
