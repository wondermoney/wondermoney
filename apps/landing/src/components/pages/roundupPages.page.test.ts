import { getContainerRenderer } from "@astrojs/react"
import { experimental_AstroContainer as AstroContainer } from "astro/container"
import { loadRenderers } from "astro:container"
import { beforeAll, describe, expect, it } from "vitest"
import { getComparison } from "@/lib/comparisons"
import { SUPPORTED_LANGS } from "@/lib/i18nLocale"
import { selfHostingDocsUrl } from "@/lib/openSource"
import { toLocalizedPath } from "@/lib/routes"
import { SELF_HOSTED_COMPETITORS, SELF_HOSTED_ROWS, selfHostedListings } from "@/lib/selfHostedApps"
import { inLanguage } from "@/lib/structuredData"
import { getTranslations } from "@/lib/translations"
import BestBudgetingAppsPage from "./BestBudgetingAppsPage.astro"
import ComparisonPage from "./ComparisonPage.astro"
import FeaturePage from "./FeaturePage.astro"
import SelfHostedAppsPage from "./SelfHostedAppsPage.astro"

/**
 * The roundup pages as the build renders them. `tests/missingValues.ts` fails a page that prints a
 * text without one of its values.
 */
let container: Awaited<ReturnType<typeof AstroContainer.create>>

beforeAll(async () => {
	container = await AstroContainer.create({ renderers: await loadRenderers([getContainerRenderer()]) })
})

/** The structured data the page carries, as the objects of its JSON-LD scripts. */
function jsonLd(html: string): Array<Record<string, unknown>> {
	return [...html.matchAll(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gu)]
		.map(([, json]) => JSON.parse(json!) as Record<string, unknown> | Array<Record<string, unknown>>)
		.flat()
}

/** The text of every element a pattern matches, without its tags. */
const texts = (html: string, pattern: RegExp) => [...html.matchAll(pattern)].map(([, inner]) => inner!.replace(/<[^>]+>/gu, "").trim())

/** The markup with the apostrophes and quotes its texts hold as they were written. */
const decode = (html: string) => html.replaceAll("&#39;", "'").replaceAll("&#34;", '"').replaceAll("&quot;", '"')

describe.each(SUPPORTED_LANGS)("roundup pages in %s", (locale) => {
	const path = toLocalizedPath("pageSelfHostedApps", locale)

	it("prints the self-hosted apps page with every app, row and source", async () => {
		const html = await container.renderToString(SelfHostedAppsPage, { props: { locale } })

		expect(html).not.toMatch(/\{\{\s*\w+\s*\}\}/)
		// A key with no text prints itself.
		expect(html).not.toMatch(/>\s*lp\.\w+/)
		const names = selfHostedListings().map(({ name }) => name)
		const table = html.slice(html.indexOf("<table"), html.indexOf("</table>"))
		expect(texts(table, /<th scope="col"[^>]*>([\s\S]*?)<\/th>/gu).slice(1)).toEqual(names)
		expect(texts(table, /<td[^>]*>([\s\S]*?)<\/td>/gu).filter((text) => text !== "")).toHaveLength(names.length * SELF_HOSTED_ROWS.length)
		// A cell the app's own pages don't settle says so, set apart from the rest.
		expect(texts(table, /<td class="[^"]*text-muted-foreground"[^>]*>([\s\S]*?)<\/td>/gu)).toHaveLength(
			SELF_HOSTED_COMPETITORS.flatMap(({ notStated }) => notStated).length,
		)
		for (const { url } of SELF_HOSTED_COMPETITORS.flatMap(({ sources }) => sources)) expect(html).toContain(`href="${url}"`)
		expect(html).toContain(`href="${selfHostingDocsUrl(locale)}"`)

		const page = jsonLd(html).find((entry) => entry["@type"] === "WebPage")
		expect(page).toMatchObject({ url: `https://wonder.money${path}` })
		expect((page?.about as Array<{ name: string }>).map(({ name }) => name)).toEqual(names)
	})

	it.each([
		["compareActualBudget", "https://actualbudget.org/docs/config/multi-user"],
		["compareFireflyIii", "https://docs.firefly-iii.org/how-to/firefly-iii/features/multi-user/"],
	] as const)("says the same about sharing on %s and here, with the day its source was read", async (routeId, url) => {
		const t = getTranslations(locale)
		const sharing = t(`lp.${routeId}.rows.household`)
		const date = new Intl.DateTimeFormat(inLanguage(locale), { dateStyle: "long", timeZone: "UTC" }).format(
			new Date(`${getComparison(routeId).sources.find((source) => source.url === url)?.checked}T00:00:00Z`),
		)
		const comparison = decode(await container.renderToString(ComparisonPage, { props: { locale, routeId } }))
		expect(comparison).toContain(sharing)
		expect(comparison.slice(comparison.indexOf(`href="${url}"`)).split("</li>")[0]).toContain(
			t("lp.bestBudgetingApps.checkedOn", { date }),
		)
		expect(decode(await container.renderToString(SelfHostedAppsPage, { props: { locale } }))).toContain(sharing)
	})

	it("links it from the Europe roundup, a self-hosted app's comparison and the self-hosting page, and from no other comparison", async () => {
		const link = `href="${path}"`
		expect(await container.renderToString(BestBudgetingAppsPage, { props: { locale } })).toContain(link)
		expect(await container.renderToString(ComparisonPage, { props: { locale, routeId: "compareSure" } })).toContain(link)
		expect(await container.renderToString(FeaturePage, { props: { locale, routeId: "featureSelfHosting" } })).toContain(link)
		expect(await container.renderToString(ComparisonPage, { props: { locale, routeId: "compareYnab" } })).not.toContain(link)
	})
})
