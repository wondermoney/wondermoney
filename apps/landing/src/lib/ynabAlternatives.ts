/**
 * "Free YNAB alternatives in Europe" (`pageYnabAlternatives`), drawn by
 * `src/components/pages/YnabAlternativesPage.astro`: the apps with a free way to budget that someone
 * living in Europe can use, WonderMoney among them, in alphabetical order and never ranked, with
 * what each keeps of YNAB's method and what it takes from a YNAB export.
 *
 * The rules are the comparison pages' (`comparisons.ts`, #1320). Every statement about another app
 * is read on its own site, docs, app store listing or repository (`sources`) on the `checked` date,
 * never from a third party, and a row its pages don't settle is listed in `notStated` rather than
 * guessed. Re-check every entry each quarter: update the copy in all six locales and bump `checked`,
 * which the page prints. `ynabAlternatives.test.ts` fails once it is more than
 * COMPARISON_STALE_AFTER_DAYS old.
 *
 * A row the comparison pages also have prints their cell, WonderMoney's included, so the two can't
 * disagree. The rest, and the apps without a comparison page, have their own cells under
 * `lp.ynabAlternatives.apps.<key>.rows.<row>`. What the page says about importing from YNAB into
 * WonderMoney is what the docs page "Import from YNAB" says.
 */
import { getComparison, type ComparisonRow, type ComparisonRouteId, type ComparisonSource } from "./comparisons"

/** The page's copy namespace, under `lp`. */
export const YNAB_ALTERNATIVES_NS = "ynabAlternatives"

/** The rows a comparison page may also have: label and WonderMoney's cell are `lp.comparison.rows.<row>`. */
const SHARED_ROWS = ["platforms", "europeanBanks"] as const satisfies ReadonlyArray<ComparisonRow>

type SharedRow = (typeof SHARED_ROWS)[number]

/** The table's rows, in the order it shows them: what you get, then what it keeps of YNAB. */
export const YNAB_ALTERNATIVES_ROWS = [
	"free",
	"platforms",
	"europeanBanks",
	"everyEuro",
	"rollover",
	"goals",
	"ynabData",
] as const satisfies ReadonlyArray<SharedRow | "free" | "everyEuro" | "rollover" | "goals" | "ynabData">

export type YnabAlternativesRow = (typeof YNAB_ALTERNATIVES_ROWS)[number]

/**
 * What WonderMoney doesn't do, as full copy keys, each checked against its docs. Two are the
 * self-hosted apps page's lines, which hold at wonder.money too.
 */
export const YNAB_ALTERNATIVES_MISSING = [
	`lp.${YNAB_ALTERNATIVES_NS}.missing.method`,
	`lp.${YNAB_ALTERNATIVES_NS}.missing.plan`,
	"lp.selfHostedApps.missing.bankSetup",
	`lp.${YNAB_ALTERNATIVES_NS}.missing.offline`,
	"lp.selfHostedApps.missing.brokers",
] as const

/** The steps of bringing a YNAB history along, as `lp.ynabAlternatives.importSteps.<step>`. */
export const YNAB_IMPORT_STEPS = ["export", "open", "match", "check"] as const

/**
 * Compared apps with a free plan that aren't in the table, each with the line that says why
 * (`lp.ynabAlternatives.leftOut.<routeId>`).
 */
export const YNAB_ALTERNATIVES_LEFT_OUT = [
	"compareFinary",
	"compareWalletBudgetbakers",
] as const satisfies ReadonlyArray<ComparisonRouteId>

export type YnabAlternative = Readonly<{
	/** Its copy is `lp.ynabAlternatives.apps.<key>`. */
	key: string
	name: string
	/** Its own site, for the structured data. */
	url: string
	/** Its comparison page with WonderMoney, when it has one. */
	routeId: ComparisonRouteId | null
	/** The rows its own pages don't settle: the table says so. */
	notStated: ReadonlyArray<YnabAlternativesRow>
	/** The day everything the page says about it was last read on `sources` (YYYY-MM-DD). */
	checked: string
	/** Its own pages the statements were read on. */
	sources: ReadonlyArray<ComparisonSource>
}>

/** Every app but WonderMoney. */
export const YNAB_ALTERNATIVES: ReadonlyArray<YnabAlternative> = [
	{
		key: "actualBudget",
		name: "Actual Budget",
		url: "https://actualbudget.org",
		routeId: "compareActualBudget",
		notStated: [],
		checked: "2027-01-01",
		sources: [
			{ title: "Actual Budget docs: Installing Actual", url: "https://actualbudget.org/docs/install/" },
			{ title: "Actual Budget docs: How Budgeting Works", url: "https://actualbudget.org/docs/budgeting/" },
			{ title: "Actual Budget docs: Envelope budgeting", url: "https://actualbudget.org/docs/getting-started/envelope-budgeting" },
			{ title: "Actual Budget docs: Goal templates", url: "https://actualbudget.org/docs/experimental/goal-templates" },
			{ title: "Actual Budget docs: Migrating from nYNAB", url: "https://actualbudget.org/docs/migration/nynab" },
			{ title: "Actual Budget docs: Migrating from YNAB4", url: "https://actualbudget.org/docs/migration/ynab4" },
			{ title: "Actual Budget docs: Connecting Your Bank", url: "https://actualbudget.org/docs/advanced/bank-sync" },
			{ title: "Actual Budget docs: Multi-currency", url: "https://actualbudget.org/docs/budgeting/multi-currency" },
			{ title: "Actual Budget blog: Release 26.12.0", url: "https://actualbudget.org/blog/release-26.12.0" },
		],
	},
	{
		key: "fireflyIii",
		name: "Firefly III",
		url: "https://www.firefly-iii.org",
		routeId: "compareFireflyIii",
		notStated: [],
		checked: "2027-01-01",
		sources: [
			{ title: "Firefly III docs: Introduction", url: "https://docs.firefly-iii.org/explanation/firefly-iii/about/introduction/" },
			{ title: "Firefly III docs: What it's not (zero-based budgeting)", url: "https://docs.firefly-iii.org/explanation/more-information/what-its-not/" },
			{ title: "Firefly III docs: General FAQ (YNAB)", url: "https://docs.firefly-iii.org/references/faq/firefly-iii/general/" },
			{ title: "Firefly III docs on GitHub: How to manage budgets", url: "https://github.com/firefly-iii/docs/blob/main/docs/docs/how-to/firefly-iii/finances/budgets.md" },
			{ title: "Firefly III docs on GitHub: How to use piggy banks", url: "https://github.com/firefly-iii/docs/blob/main/docs/docs/how-to/firefly-iii/finances/piggy-banks.md" },
			{ title: "Firefly III docs on GitHub: Importing data", url: "https://github.com/firefly-iii/docs/blob/main/docs/docs/tutorials/firefly-iii/importing-data.md" },
			{ title: "Firefly III docs: Third-party bank data providers", url: "https://docs.firefly-iii.org/how-to/data-importer/import/third-party-providers/" },
			{ title: "Firefly III docs: Third-party apps", url: "https://docs.firefly-iii.org/references/firefly-iii/third-parties/apps/" },
			{ title: "Firefly III docs: Third-party hosting", url: "https://docs.firefly-iii.org/references/firefly-iii/third-parties/host/" },
		],
	},
	{
		key: "gnucash",
		name: "GnuCash",
		url: "https://www.gnucash.org",
		routeId: "compareGnucash",
		// The wiki's budget page talks about neither carrying money over nor goals you can set.
		notStated: ["rollover", "goals"],
		checked: "2027-01-01",
		sources: [
			{ title: "GnuCash", url: "https://www.gnucash.org/" },
			{ title: "GnuCash guide: Storing your financial data", url: "https://www.gnucash.org/docs/v5/C/gnucash-guide/basics-files1.html" },
			{ title: "GnuCash wiki: Budgets (envelopes)", url: "https://wiki.gnucash.org/wiki/Budgets" },
			{ title: "GnuCash wiki: YNAB Migration", url: "https://wiki.gnucash.org/wiki/YNAB_Migration" },
			{ title: "GnuCash wiki: FAQ (phones)", url: "https://wiki.gnucash.org/wiki/FAQ" },
			{ title: "GnuCash manual: Online Banking Setup", url: "https://www.gnucash.org/docs/v5/C/gnucash-manual/tools-on-line-banking.html" },
			{ title: "GnuCash wiki: AqBanking", url: "https://wiki.gnucash.org/wiki/AqBanking" },
		],
	},
	{
		key: "goodbudget",
		name: "Goodbudget",
		url: "https://goodbudget.com",
		routeId: null,
		notStated: [],
		checked: "2027-01-01",
		sources: [
			{ title: "Goodbudget", url: "https://goodbudget.com/" },
			{ title: "Goodbudget: Pricing (free plan and bank sync)", url: "https://goodbudget.com/signup" },
			{ title: "Goodbudget on the Portuguese App Store (languages)", url: "https://apps.apple.com/pt/app/goodbudget-budget-planner/id471112395" },
			{ title: "Goodbudget help: Fill your envelopes", url: "https://goodbudget.com/help/getting-started-guide/step-4-fill-envelopes/" },
			{ title: "Goodbudget help: What is Available money?", url: "https://goodbudget.com/help/budgeting-with-goodbudget/what-is-available-money/" },
			{ title: "Goodbudget help: Goal and annual envelopes", url: "https://goodbudget.com/help/budgeting-with-goodbudget/goals-and-annuals/" },
			{ title: "Goodbudget help: Import transactions from your bank", url: "https://goodbudget.com/help/using-accounts/import/" },
		],
	},
	{
		key: "spendee",
		name: "Spendee",
		url: "https://www.spendee.com",
		routeId: "compareSpendee",
		notStated: ["rollover", "goals"],
		checked: "2027-01-01",
		sources: [
			{ title: "Spendee Help: Is Spendee free?", url: "https://www.spendee.com/help/is-spendee-free/" },
			{ title: "Spendee Help: Budgets", url: "https://www.spendee.com/help/budgets/" },
			{ title: "Spendee Help: Import transactions", url: "https://www.spendee.com/help/import-transactions/" },
			{ title: "Spendee: Banks by country", url: "https://www.spendee.com/banks/" },
			{ title: "Spendee Help: Anti-money laundering law", url: "https://www.spendee.com/help/anti-money-laundering/" },
			{ title: "Spendee on the US App Store (platforms and Apple Watch)", url: "https://apps.apple.com/us/app/spendee-budget-expenses/id635861140" },
		],
	},
	{
		key: "sure",
		name: "Sure",
		url: "https://sure.am",
		routeId: "compareSure",
		notStated: [],
		checked: "2027-01-01",
		sources: [
			{ title: "Sure on GitHub (README)", url: "https://github.com/we-promise/sure" },
			{ title: "Sure on GitHub: Hosting with Docker", url: "https://github.com/we-promise/sure/blob/main/docs/hosting/docker.md" },
			{ title: "Sure on GitHub: Sure Clients", url: "https://github.com/we-promise/sure/blob/main/docs/clients.md" },
			{ title: "Sure docs: Budgets", url: "https://docs.sure.am/guides/app-features/budgets" },
			{ title: "Sure docs: Goals", url: "https://docs.sure.am/guides/app-features/goals" },
			{ title: "Sure on GitHub: the YNAB import, in v2026.12.31", url: "https://github.com/we-promise/sure/blob/v2026.12.31/app/models/ynab_import.rb" },
			{ title: "Sure docs: Providers overview", url: "https://docs.sure.am/providers/overview" },
			{ title: "Sure docs: Enable Banking", url: "https://docs.sure.am/providers/enable-banking" },
			{ title: "Sure docs: Lunch Flow", url: "https://docs.sure.am/providers/lunchflow" },
		],
	},
	{
		key: "toshl",
		name: "Toshl",
		url: "https://toshl.com",
		routeId: "compareToshl",
		notStated: ["goals"],
		checked: "2027-01-01",
		sources: [
			{ title: "Toshl: Pricing (the free plan and file formats)", url: "https://toshl.com/pricing/" },
			{ title: "Toshl: Budgeting", url: "https://toshl.com/budgeting/" },
			{ title: "Toshl blog: How to Set Up Your Budgets", url: "https://toshl.com/blog/how-to-set-up-your-budgets-and-control-your-spending-web-app/" },
			{ title: "Toshl blog: How to Import Financial Data", url: "https://toshl.com/blog/how-to-import-financial-data-web-app/" },
			{ title: "Toshl: Bank connections (list by country)", url: "https://toshl.com/bank-connections/" },
			{ title: "Toshl blog: Frequently Asked Questions (tablets)", url: "https://toshl.com/blog/frequently-asked-questions-faq/" },
		],
	},
]

/** The copy key of WonderMoney's own entry under `lp.ynabAlternatives.apps`. */
export const YNAB_ALTERNATIVES_WONDERMONEY_KEY = "wonderMoney"

/** An app on the page: one of YNAB_ALTERNATIVES, or WonderMoney, which has no entry there. */
export type YnabAlternativeListing = Readonly<{ key: string; name: string; competitor: YnabAlternative | null }>

/** Every app on the page, WonderMoney included, in alphabetical order. */
export function ynabAlternativeListings(): YnabAlternativeListing[] {
	return [
		...YNAB_ALTERNATIVES.map((app): YnabAlternativeListing => ({ key: app.key, name: app.name, competitor: app })),
		{ key: YNAB_ALTERNATIVES_WONDERMONEY_KEY, name: "WonderMoney", competitor: null },
	].sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }))
}

const isSharedRow = (row: YnabAlternativesRow): row is SharedRow => (SHARED_ROWS as ReadonlyArray<YnabAlternativesRow>).includes(row)

/** The copy key of a row's label: the comparison pages' for a row they share, or the page's own. */
export function ynabAlternativesLabelKey(row: YnabAlternativesRow): string {
	return isSharedRow(row) ? `lp.comparison.rows.${row}.label` : `lp.${YNAB_ALTERNATIVES_NS}.rows.${row}`
}

/**
 * The copy key of an app's cell: the comparison pages' own where they have the row, this page's
 * otherwise; null when the app's own pages don't settle it. What's free of WonderMoney is the
 * comparison pages' price.
 */
export function ynabAlternativesCellKey({ key, competitor }: YnabAlternativeListing, row: YnabAlternativesRow): string | null {
	const own = `lp.${YNAB_ALTERNATIVES_NS}.apps.${key}.rows.${row}`
	if (!competitor) {
		if (row === "free") return "lp.comparison.rows.price.wonderMoney"
		return isSharedRow(row) ? `lp.comparison.rows.${row}.wonderMoney` : own
	}
	if (competitor.notStated.includes(row)) return null
	return competitor.routeId && isSharedRow(row) ? `lp.${getComparison(competitor.routeId).ns}.rows.${row}` : own
}

/** The oldest `checked` date (YYYY-MM-DD) among the apps. */
export function ynabAlternativesOldestChecked(): string {
	return YNAB_ALTERNATIVES.map(({ checked }) => checked).reduce((oldest, date) => (date < oldest ? date : oldest))
}
