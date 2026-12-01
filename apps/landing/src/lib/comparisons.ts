/**
 * The "WonderMoney vs <competitor>" pages (`/{lang}/compare/{slug}`), drawn by
 * `src/components/pages/ComparisonPage.astro`. One entry per COMPARISON_ROUTE_IDS route.
 *
 * Copy: the shared labels and WonderMoney's column are `lp.comparison.*`; each page's own copy,
 * including the competitor's column (`rows.<row>`), is `lp.<ns>.*`, in all six locales.
 *
 * Every statement about a competitor must be read on its own site or docs (listed in `sources`)
 * on the `checked` date, never from a third party; quote its prices as it publishes them, in its
 * currency. Re-check every entry each quarter, and when a competitor announces a change: update
 * the copy in all six locales and bump `checked`, which the page prints.
 */
import { COMPARISON_ROUTE_IDS, type ComparisonRouteId } from "./routes"

/** A row of the comparison table: its label and WonderMoney's cell are `lp.comparison.rows.<row>`. */
export const COMPARISON_ROWS = [
	"price",
	"openSource",
	"hosting",
	"platforms",
	"europeanBanks",
	"northAmericanBanks",
	"budgeting",
	"investments",
	"household",
] as const

export type ComparisonRow = (typeof COMPARISON_ROWS)[number]

// A row is left out where the competitor's own pages don't settle it, rather than guessed.
const ROWS_WITHOUT_HOUSEHOLD = COMPARISON_ROWS.filter((row) => row !== "household")

export type ComparisonSource = Readonly<{ title: string; url: string }>

export type Comparison = Readonly<{
	/** The translation namespace under `lp`. */
	ns: string
	/** The competitor's name as it publishes it; not translated. */
	competitor: string
	/** The rows the page shows, in order; the competitor's cells are `lp.<ns>.rows.<row>`. */
	rows: ReadonlyArray<ComparisonRow>
	/** The day every statement about the competitor was last read on `sources` (YYYY-MM-DD). */
	checked: string
	/** The competitor's own pages the statements were read on. */
	sources: ReadonlyArray<ComparisonSource>
}>

export const COMPARISONS = {
	compareActualBudget: {
		ns: "compareActualBudget",
		competitor: "Actual Budget",
		rows: ROWS_WITHOUT_HOUSEHOLD,
		checked: "2026-12-01",
		sources: [
			{ title: "Actual Budget docs: Installing Actual", url: "https://actualbudget.org/docs/install/" },
			{ title: "Actual Budget docs: Connecting Your Bank", url: "https://actualbudget.org/docs/advanced/bank-sync" },
			{ title: "Actual Budget docs: Frequently Asked Questions", url: "https://actualbudget.org/docs/faq" },
			{ title: "Actual Budget docs: Accounts", url: "https://actualbudget.org/docs/accounts/" },
			{ title: "Actual Budget on GitHub (licence)", url: "https://github.com/actualbudget/actual" },
		],
	},
	compareFireflyIii: {
		ns: "compareFireflyIii",
		competitor: "Firefly III",
		rows: ROWS_WITHOUT_HOUSEHOLD,
		checked: "2026-12-01",
		sources: [
			{ title: "Firefly III docs: Introduction", url: "https://docs.firefly-iii.org/explanation/firefly-iii/about/introduction/" },
			{ title: "Firefly III docs: General FAQ", url: "https://docs.firefly-iii.org/references/faq/firefly-iii/general/" },
			{ title: "Firefly III docs: The data importer", url: "https://docs.firefly-iii.org/explanation/data-importer/introduction/" },
			{ title: "Firefly III docs: Zero-based budgeting", url: "https://docs.firefly-iii.org/explanation/firefly-iii/background/zero-based-budgeting/" },
			{ title: "Firefly III docs: Third-party apps", url: "https://docs.firefly-iii.org/references/firefly-iii/third-parties/apps/" },
			{ title: "Firefly III on GitHub (licence)", url: "https://github.com/firefly-iii/firefly-iii" },
		],
	},
	compareMonarch: {
		ns: "compareMonarch",
		competitor: "Monarch Money",
		rows: COMPARISON_ROWS,
		checked: "2026-12-01",
		sources: [
			{ title: "Monarch: Pricing", url: "https://www.monarch.com/pricing" },
			{ title: "Monarch: Monarch now available in Canada", url: "https://www.monarch.com/canada" },
			{ title: "Monarch: Budgeting", url: "https://www.monarch.com/features/budgeting" },
			{ title: "Monarch: Tracking", url: "https://www.monarch.com/features/tracking" },
			{ title: "Monarch help center: Monarch FAQs", url: "https://help.monarch.com/hc/en-us/articles/19985735202068-Monarch-FAQs" },
		],
	},
} as const satisfies Record<ComparisonRouteId, Comparison>

export function getComparison(routeId: ComparisonRouteId): Comparison {
	return COMPARISONS[routeId]
}

export { COMPARISON_ROUTE_IDS, type ComparisonRouteId }
