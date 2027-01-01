import { getContainerRenderer } from "@astrojs/react"
import { experimental_AstroContainer as AstroContainer } from "astro/container"
import { loadRenderers } from "astro:container"
import { beforeAll, describe, expect, it } from "vitest"
import { ROUNDUP_TABLE_ROWS, roundupApps, roundupCellKey } from "@/lib/bestBudgetingApps"
import { COMPARISONS, COMPARISON_STALE_AFTER_DAYS, daysSinceChecked, getComparison, type ComparisonRouteId } from "@/lib/comparisons"
import { COUNTRY_APPS, COUNTRY_APPS_ROWS, COUNTRY_BANK_ROWS, countryAppListings, countryAppsCited } from "@/lib/countryApps"
import { SUPPORTED_LANGS } from "@/lib/i18nLocale"
import { selfHostingDocsUrl, ynabImportDocsUrl } from "@/lib/openSource"
import { pageMarkdown, wordsMissingFromPage } from "@/lib/pageMarkdown"
import { bankDirectoryPath, toLocalizedPath, toLocalizedPathname } from "@/lib/routes"
import { SELF_HOSTED_COMPETITORS, SELF_HOSTED_ROWS, selfHostedListings } from "@/lib/selfHostedApps"
import { isSitemapPage } from "@/lib/sitemap"
import { EXCEL_CSV_VALUES, SPREADSHEET_EXPORT_CHECKED, SPREADSHEET_EXPORTS } from "@/lib/spreadsheetGuide"
import { inLanguage } from "@/lib/structuredData"
import { getTranslations } from "@/lib/translations"
import { YNAB_ALTERNATIVES, YNAB_ALTERNATIVES_LEFT_OUT, YNAB_ALTERNATIVES_ROWS, ynabAlternativeListings } from "@/lib/ynabAlternatives"
import BankDirectoryPage from "./BankDirectoryPage.astro"
import BestBudgetingAppsPage from "./BestBudgetingAppsPage.astro"
import ComparisonPage from "./ComparisonPage.astro"
import CountryAppsPage from "./CountryAppsPage.astro"
import FeaturePage from "./FeaturePage.astro"
import SelfHostedAppsPage from "./SelfHostedAppsPage.astro"
import SpreadsheetGuidePage from "./SpreadsheetGuidePage.astro"
import TopLevelPage from "./TopLevelPage.astro"
import YnabAlternativesPage from "./YnabAlternativesPage.astro"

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

it("keeps spreadsheet export instructions current", () => {
	const days = daysSinceChecked(SPREADSHEET_EXPORT_CHECKED, new Date())
	expect(days).toBeGreaterThanOrEqual(0)
	expect(days).toBeLessThanOrEqual(COMPARISON_STALE_AFTER_DAYS)
})

describe.each(SUPPORTED_LANGS)("roundup pages in %s", (locale) => {
	const path = toLocalizedPath("pageSelfHostedApps", locale)

	it("publishes the spreadsheet guide, its sources and its Markdown copy", async () => {
		const guide = toLocalizedPath("pageSpreadsheetGuide", locale)
		const url = `https://wonder.money${guide}`
		const html = await container.renderToString(SpreadsheetGuidePage, { props: { locale }, request: new Request(url) })
		const t = getTranslations(locale)
		expect(html).not.toMatch(/>\s*lp\.\w+/)
		expect(html).toContain('data-page-id="pageSpreadsheetGuide"')
		expect(html).toContain(`href="${url}.md"`)
		expect(isSitemapPage(url)).toBe(true)
		for (const other of SUPPORTED_LANGS) expect(toLocalizedPathname(guide, other)).toBe(toLocalizedPath("pageSpreadsheetGuide", other))
		expect(jsonLd(html)).toContainEqual(expect.objectContaining({ "@type": "WebPage", dateModified: SPREADSHEET_EXPORT_CHECKED, url }))
		expect(decode(html)).toContain(t("lp.spreadsheetGuide.heroTitle"))
		const markdown = pageMarkdown(html, guide)
		expect(wordsMissingFromPage(markdown, html)).toEqual([])
		for (const source of [...SPREADSHEET_EXPORTS.map(({ url }) => url), EXCEL_CSV_VALUES]) expect(markdown).toContain(source)
		expect(markdown).toContain(`https://docs.wonder.money/${locale}/docs/accounts-transactions/import-transactions-csv`)
		expect(markdown).toContain("transactions.csv")
	})

	it("links the spreadsheet guide from the comparison list and imports feature", async () => {
		const link = `href="${toLocalizedPath("pageSpreadsheetGuide", locale)}"`
		expect(await container.renderToString(BestBudgetingAppsPage, { props: { locale } })).toContain(link)
		expect(await container.renderToString(FeaturePage, { props: { locale, routeId: "featureImports" } })).toContain(link)
	})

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

	it.each(Object.keys(COMPARISONS) as ComparisonRouteId[])("prints %s with every cell and source, and says whose page it is", async (routeId) => {
		const t = getTranslations(locale)
		const { ns, competitor, rows, sources, checked } = getComparison(routeId)
		const html = await container.renderToString(ComparisonPage, { props: { locale, routeId } })
		const page = decode(html)

		expect(html).not.toMatch(/\{\{\s*\w+\s*\}\}/)
		expect(html).not.toMatch(/>\s*lp\.\w+/)
		expect(page).toContain(decode(t("lp.comparison.disclosure", { name: competitor })))
		for (const row of rows) {
			expect(page, row).toContain(t(`lp.${ns}.rows.${row}`))
			expect(page, row).toContain(t(`lp.comparison.rows.${row}.wonderMoney`))
		}
		for (const key of ["chooseThem1", "chooseThem2", "chooseThem3", "chooseUs1", "chooseUs2", "chooseUs3", "verdict"]) {
			expect(page, key).toContain(t(`lp.${ns}.${key}`))
		}
		for (const { url } of sources) expect(html).toContain(`href="${url}"`)
		// A source read on another day than the rest says which.
		for (const source of sources) {
			if (!source.checked) continue
			const date = new Intl.DateTimeFormat(inLanguage(locale), { dateStyle: "long", timeZone: "UTC" }).format(
				new Date(`${source.checked}T00:00:00Z`),
			)
			expect(page.slice(page.indexOf(`href="${source.url}"`)).split("</li>")[0], source.url).toContain(
				t("lp.bestBudgetingApps.checkedOn", { date }),
			)
		}
		expect(jsonLd(html).find((entry) => entry["@type"] === "WebPage")).toMatchObject({
			url: `https://wonder.money${toLocalizedPath(routeId, locale)}`,
			dateModified: checked,
		})
	})

	it("says the same about Ghostfolio on its comparison page and here", async () => {
		const t = getTranslations(locale)
		const here = decode(await container.renderToString(SelfHostedAppsPage, { props: { locale } }))
		for (const row of ["openSource", "europeanBanks", "investments", "household", "platforms", "importExport"]) {
			expect(here, row).toContain(t(`lp.compareGhostfolio.rows.${row}`))
		}
		expect(here).toContain(`href="${toLocalizedPath("compareGhostfolio", locale)}"`)
	})

	it("leaves Ghostfolio out of the Europe roundup, says why and links its comparison", async () => {
		const t = getTranslations(locale)
		const roundup = decode(await container.renderToString(BestBudgetingAppsPage, { props: { locale } }))
		expect(roundup).toContain(t("lp.bestBudgetingApps.leftOut.compareGhostfolio"))
		expect(roundup).toContain(`href="${toLocalizedPath("compareGhostfolio", locale)}"`)
	})

	it("links the GnuCash comparison from the line that leaves it out of the table, and from the Europe roundup", async () => {
		const link = `href="${toLocalizedPath("compareGnucash", locale)}"`
		expect(await container.renderToString(SelfHostedAppsPage, { props: { locale } })).toContain(link)
		expect(await container.renderToString(BestBudgetingAppsPage, { props: { locale } })).toContain(link)
	})

	it.each(["compareToshl", "compareSpendee"] as const)("lists %s in the Europe roundup, with its own cells and a link to its comparison", async (routeId) => {
		const t = getTranslations(locale)
		const roundup = decode(await container.renderToString(BestBudgetingAppsPage, { props: { locale } }))
		const { ns } = getComparison(routeId)
		expect(roundup).toContain(`href="${toLocalizedPath(routeId, locale)}"`)
		for (const line of ["bestFor", "skipIf"]) expect(roundup).toContain(t(`lp.bestBudgetingApps.apps.${ns}.${line}`))
		for (const app of roundupApps().filter((listed) => listed.routeId === routeId)) {
			for (const row of ROUNDUP_TABLE_ROWS) expect(roundup, row).toContain(t(roundupCellKey(app, row)!))
		}
	})

	it("links it from the Europe roundup, a self-hosted app's comparison and the self-hosting page, and from no other comparison", async () => {
		const link = `href="${path}"`
		expect(await container.renderToString(BestBudgetingAppsPage, { props: { locale } })).toContain(link)
		expect(await container.renderToString(ComparisonPage, { props: { locale, routeId: "compareSure" } })).toContain(link)
		expect(await container.renderToString(FeaturePage, { props: { locale, routeId: "featureSelfHosting" } })).toContain(link)
		expect(await container.renderToString(ComparisonPage, { props: { locale, routeId: "compareYnab" } })).not.toContain(link)
	})

	it("prints the YNAB alternatives page with every app, row and source, and links the import guide", async () => {
		const t = getTranslations(locale)
		const html = await container.renderToString(YnabAlternativesPage, { props: { locale } })

		expect(html).not.toMatch(/\{\{\s*\w+\s*\}\}/)
		expect(html).not.toMatch(/>\s*lp\.\w+/)
		const names = ynabAlternativeListings().map(({ name }) => name)
		const table = html.slice(html.indexOf("<table"), html.indexOf("</table>"))
		expect(texts(table, /<th scope="col"[^>]*>([\s\S]*?)<\/th>/gu).slice(1)).toEqual(names)
		expect(texts(table, /<td[^>]*>([\s\S]*?)<\/td>/gu).filter((text) => text !== "")).toHaveLength(names.length * YNAB_ALTERNATIVES_ROWS.length)
		expect(texts(table, /<td class="[^"]*text-muted-foreground"[^>]*>([\s\S]*?)<\/td>/gu)).toHaveLength(
			YNAB_ALTERNATIVES.flatMap(({ notStated }) => notStated).length,
		)
		for (const { url } of [...YNAB_ALTERNATIVES.flatMap(({ sources }) => sources), ...getComparison("compareYnab").sources]) {
			expect(html).toContain(`href="${url}"`)
		}
		for (const routeId of YNAB_ALTERNATIVES_LEFT_OUT) {
			expect(decode(html)).toContain(t(`lp.ynabAlternatives.leftOut.${routeId}`))
		}
		expect(html).toContain(`href="${ynabImportDocsUrl(locale)}"`)

		const page = jsonLd(html).find((entry) => entry["@type"] === "WebPage")
		expect(page).toMatchObject({ url: `https://wonder.money${toLocalizedPath("pageYnabAlternatives", locale)}` })
		expect((page?.about as Array<{ name: string }>).map(({ name }) => name)).toEqual(names)
	})

	it("links the YNAB alternatives from the YNAB comparison, the Europe roundup and the budget app page, and back", async () => {
		const link = `href="${toLocalizedPath("pageYnabAlternatives", locale)}"`
		expect(await container.renderToString(ComparisonPage, { props: { locale, routeId: "compareYnab" } })).toContain(link)
		expect(await container.renderToString(BestBudgetingAppsPage, { props: { locale } })).toContain(link)
		expect(await container.renderToString(TopLevelPage, { props: { locale, routeId: "pageBudgetApp" } })).toContain(link)
		expect(await container.renderToString(ComparisonPage, { props: { locale, routeId: "compareSure" } })).not.toContain(link)

		const html = await container.renderToString(YnabAlternativesPage, { props: { locale } })
		for (const routeId of ["compareYnab", "pageBestBudgetingApps", "pageBudgetApp"] as const) {
			expect(html, routeId).toContain(`href="${toLocalizedPath(routeId, locale)}"`)
		}
	})

	it.each(COUNTRY_APPS)("prints $ns with every app, bank app, row and source", async (country) => {
		const t = getTranslations(locale)
		const html = await container.renderToString(CountryAppsPage, { props: { locale, page: country } })

		expect(html).not.toMatch(/\{\{\s*\w+\s*\}\}/)
		expect(html).not.toMatch(/>\s*lp\.\w+/)
		const names = countryAppListings(country).map(({ name }) => name)
		const tables = [
			{ names, rows: COUNTRY_APPS_ROWS.length, notStated: country.apps.flatMap(({ notStated }) => notStated).length },
			{
				names: country.bankApps.map(({ name }) => name),
				rows: COUNTRY_BANK_ROWS.length,
				notStated: country.bankApps.flatMap(({ notStated }) => notStated).length,
			},
		]
		const markup = html.match(/<table[\s\S]*?<\/table>/gu) ?? []
		expect(markup).toHaveLength(tables.length)
		tables.forEach((expected, index) => {
			const table = decode(markup[index]!)
			expect(texts(table, /<th scope="col"[^>]*>([\s\S]*?)<\/th>/gu).slice(1)).toEqual(expected.names)
			expect(texts(table, /<td[^>]*>([\s\S]*?)<\/td>/gu).filter((text) => text !== "")).toHaveLength(expected.names.length * expected.rows)
			expect(texts(table, /<td class="[^"]*text-muted-foreground"[^>]*>([\s\S]*?)<\/td>/gu)).toHaveLength(expected.notStated)
		})
		for (const { url } of countryAppsCited(country).flatMap(({ sources }) => sources)) expect(html).toContain(`href="${url}"`)
		for (const { key } of country.leftOut) expect(decode(html)).toContain(t(`lp.${country.ns}.leftOut.${key}`))

		const page = jsonLd(html).find((entry) => entry["@type"] === "WebPage")
		expect(page).toMatchObject({ url: `https://wonder.money${toLocalizedPath(country.routeId, locale)}` })
		expect((page?.about as Array<{ name: string }>).map(({ name }) => name)).toEqual(names)
	})

	it.each(COUNTRY_APPS)("links $ns from the Europe roundup and that country's banks, and back", async (country) => {
		const link = `href="${toLocalizedPath(country.routeId, locale)}"`
		expect(await container.renderToString(BestBudgetingAppsPage, { props: { locale } })).toContain(link)
		expect(await container.renderToString(BankDirectoryPage, { props: { locale, country: country.country } })).toContain(link)
		expect(await container.renderToString(BankDirectoryPage, { props: { locale, country: country.country === "FR" ? "DE" : "FR" } })).not.toContain(link)

		const html = await container.renderToString(CountryAppsPage, { props: { locale, page: country } })
		expect(html).toContain(`href="${toLocalizedPath("pageBestBudgetingApps", locale)}"`)
		expect(html).toContain(`href="${bankDirectoryPath(country.country, locale)}"`)
	})
})
