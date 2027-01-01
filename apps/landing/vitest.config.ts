import { fileURLToPath } from "node:url"
import { configDefaults, defineConfig } from "vitest/config"

export default defineConfig({
	test: {
		projects: [
			{
				resolve: {
					alias: [{ find: /^@\/(.*)$/, replacement: fileURLToPath(new URL("./src/$1", import.meta.url)) }],
				},
				test: {
					name: "unit",
					// Component tests opt into a DOM with `// @vitest-environment jsdom`.
					environment: "node",
					// Tests read translations synchronously from the registry (`src/lib/translations.ts`),
					// which the server fills at import time, exactly as `Layout.astro` does for a page.
					setupFiles: ["./tests/setup.ts"],
					include: ["src/**/*.test.{ts,tsx}"],
					exclude: [...configDefaults.exclude, "src/**/*.page.test.ts"],
				},
			},
			// Tests that render `.astro` files need Astro's own Vite plugins.
			"./vitest.pages.config.ts",
		],
	},
})
