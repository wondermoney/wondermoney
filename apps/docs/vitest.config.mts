import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: [{ find: /^@\/(.*)$/, replacement: fileURLToPath(new URL('./$1', import.meta.url)) }],
  },
  test: {
    // Tests that need a DOM opt into it with `// @vitest-environment jsdom`.
    environment: 'node',
    // Fumadocs' middleware imports `next/server` without an extension, which only a bundler resolves.
    server: { deps: { inline: [/fumadocs-core/] } },
    include: ['{components,lib}/**/*.test.{ts,tsx}'],
  },
});
