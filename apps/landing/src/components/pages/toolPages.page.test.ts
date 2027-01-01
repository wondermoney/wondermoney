import { getContainerRenderer } from "@astrojs/react"
import { experimental_AstroContainer as AstroContainer } from "astro/container"
import { loadRenderers } from "astro:container"
import { beforeAll, describe, expect, it } from "vitest"
import { SUPPORTED_LANGS } from "@/lib/i18nLocale"
import { getToolStaticPaths } from "@/lib/pageStaticPaths"
import ToolDetailPage from "./ToolDetailPage.astro"

/**
 * Every tool page as the build renders it: the calculator with its example, its guide and the
 * texts around them. `tests/missingValues.ts` fails the page that prints a text without one of
 * its values, which reads as a hole in the sentence and not as `{{`.
 */
let container: Awaited<ReturnType<typeof AstroContainer.create>>

beforeAll(async () => {
	container = await AstroContainer.create({ renderers: await loadRenderers([getContainerRenderer()]) })
})

describe.each(SUPPORTED_LANGS)("tool pages in %s", (locale) => {
	const routeIds = getToolStaticPaths(locale).map(({ props }) => props.routeId)

	it.each(routeIds)("%s prints every value its texts ask for", async (routeId) => {
		const html = await container.renderToString(ToolDetailPage, { props: { locale, routeId } })

		expect(html).toContain("<h1")
		expect(html).not.toMatch(/\{\{\s*\w+\s*\}\}/)
	})
})
