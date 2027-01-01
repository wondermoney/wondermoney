import { getViteConfig } from "astro/config"

/** Tests that render whole `.astro` pages (`*.page.test.ts`), with the site's own Astro config. */
export default getViteConfig({
	test: {
		name: "pages",
		environment: "node",
		setupFiles: ["./tests/setup.ts"],
		include: ["src/**/*.page.test.ts"],
	},
})
