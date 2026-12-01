/**
 * The home page's figures (`HomeFacts.astro`): each one counted from the data the site ships,
 * never typed into the copy, so it stays true when the data refreshes. Each fact is one sentence
 * that starts with its figure, and a source line naming and linking where the figure comes from.
 * The electricity offers module is large and must only be imported dynamically
 * (`electricityOffersScript.test.ts`), so the facts are loaded once per build, async.
 */
import { PPR_FUNDS, PPR_FUNDS_SOURCE } from "./calculators/data/pprFunds"
import type { Lang } from "./i18nLocale"
import { formatMoney, formatNumber, toIntlLocale } from "./numberFormat"
import { toLocalizedPath, toToolsHubPath } from "./routes"
import { TOOLS_CATALOG } from "./toolsCatalog"
import type { Translate } from "./translations"

export const HOME_FACT_KEYS = ["price", "tools", "electricity", "ppr"] as const

export type HomeFactKey = (typeof HOME_FACT_KEYS)[number]

/** The placeholder a source line puts its link at. */
export const SOURCE_LINK_PLACEHOLDER = "{{link}}"

export interface HomeFactCounts {
	readonly tools: number
	readonly electricityOffers: number
	readonly electricitySuppliers: number
	/** The day ERSE produced the export, YYYY-MM-DD. */
	readonly electricityExportedOn: string
	readonly pprFunds: number
	/** The day the CMVM list was read, YYYY-MM-DD. */
	readonly pprReadOn: string
}

export interface HomeFact {
	readonly key: HomeFactKey
	/** The figure, as the sentence starts with it ("571", "€0"). */
	readonly figure: string
	/** The rest of the sentence, after the figure. */
	readonly text: string
	readonly source: {
		readonly before: string
		readonly link: { readonly href: string; readonly label: string }
		readonly after: string
	}
}

let counts: Promise<HomeFactCounts> | undefined

/** The figures, counted from the data modules once per build. */
export function loadHomeFactCounts(): Promise<HomeFactCounts> {
	counts ??= countHomeFacts()
	return counts
}

async function countHomeFacts(): Promise<HomeFactCounts> {
	const { ELECTRICITY_OFFERS_SOURCE } = await import("./calculators/data/electricityOffers")

	return {
		tools: TOOLS_CATALOG.length,
		electricityOffers: ELECTRICITY_OFFERS_SOURCE.offerCount,
		electricitySuppliers: ELECTRICITY_OFFERS_SOURCE.supplierCount,
		electricityExportedOn: ELECTRICITY_OFFERS_SOURCE.exportedOn,
		pprFunds: PPR_FUNDS.length,
		pprReadOn: PPR_FUNDS_SOURCE.fetchedOn,
	}
}

/** An ISO day in words ("17 November 2026"), the same in Node and browsers (UTC). */
function formatDay(locale: Lang, iso: string): string {
	const [year, month, day] = iso.split("-").map(Number)
	return new Intl.DateTimeFormat(toIntlLocale(locale), {
		day: "numeric",
		month: "long",
		year: "numeric",
		timeZone: "UTC",
	}).format(new Date(Date.UTC(year, month - 1, day)))
}

/** Splits a source line around its link: the copy holds `{{link}}` exactly once. */
function sourceLine(template: string, href: string, label: string): HomeFact["source"] {
	const parts = template.split(SOURCE_LINK_PLACEHOLDER)
	if (parts.length !== 2) throw new Error(`A home fact's source line needs ${SOURCE_LINK_PLACEHOLDER} once: ${template}`)
	return { before: parts[0], link: { href, label }, after: parts[1] }
}

export function buildHomeFacts(locale: Lang, t: Translate, c: HomeFactCounts): HomeFact[] {
	const k = (key: string) => `lp.homeFacts.${key}`
	const link = { link: SOURCE_LINK_PLACEHOLDER }

	return [
		{
			key: "price",
			figure: formatMoney(locale, 0),
			text: t(k("price.text")),
			source: sourceLine(t(k("price.source"), link), toLocalizedPath("featureSelfHosting", locale), t(k("price.link"))),
		},
		{
			key: "tools",
			figure: formatNumber(locale, c.tools),
			text: t(k("tools.text")),
			source: sourceLine(t(k("tools.source"), link), toToolsHubPath(locale), t(k("tools.link"))),
		},
		{
			key: "electricity",
			figure: formatNumber(locale, c.electricityOffers),
			text: t(k("electricity.text"), { suppliers: formatNumber(locale, c.electricitySuppliers) }),
			source: sourceLine(
				t(k("electricity.source"), { ...link, date: formatDay(locale, c.electricityExportedOn) }),
				toLocalizedPath("toolElectricityTariffComparison", locale),
				t(k("electricity.link")),
			),
		},
		{
			key: "ppr",
			figure: formatNumber(locale, c.pprFunds),
			text: t(k("ppr.text")),
			source: sourceLine(
				t(k("ppr.source"), { ...link, date: formatDay(locale, c.pprReadOn) }),
				toLocalizedPath("toolPprComparison", locale),
				t(k("ppr.link")),
			),
		},
	]
}
