import { fileURLToPath } from "node:url"
import { defineConfig } from "vitest/config"

export default defineConfig({
	resolve: {
		alias: [{ find: /^@\/(.*)$/, replacement: fileURLToPath(new URL("./src/$1", import.meta.url)) }],
	},
	test: {
		// Component tests opt into a DOM with `// @vitest-environment jsdom`.
		environment: "node",
		// Tests read translations synchronously from the registry (`src/lib/translations.ts`),
		// which the server fills at import time, exactly as `Layout.astro` does for a page.
		setupFiles: ["./tests/setup.ts"],
		include: ["src/**/*.test.{ts,tsx}"],
	},
})
