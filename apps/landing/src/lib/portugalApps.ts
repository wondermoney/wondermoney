/**
 * "The best budgeting apps in Portugal" (`pageBestAppsPortugal`), drawn by
 * `src/components/pages/PortugalAppsPage.astro`: apps someone in Portugal can budget with,
 * WonderMoney among them, in alphabetical order and never ranked, then what the banks' own apps do
 * with accounts at other banks. It holds only what is specific to Portugal: the Portuguese banks an
 * app names, its Portuguese, its price there and what it has for Portuguese products.
 *
 * The rules are the comparison pages' (`comparisons.ts`, #1320). Every statement about another app
 * is read on its own site or app store listing (`sources`) on the `checked` date, never from a third
 * party, and a row its pages don't settle is listed in `notStated` rather than guessed. Re-check
 * every entry each quarter: update the copy in all six locales and bump `checked`, which the page
 * prints. `portugalApps.test.ts` fails once it is more than COMPARISON_STALE_AFTER_DAYS old.
 *
 * A row the comparison pages also have prints their cell where the app has such a page. The rest is
 * `lp.portugalApps.apps.<key>.rows.<row>`. WonderMoney's own banks come from the bank coverage list
 * (`src/content/bank-coverage.json`), whose count the page prints.
 */
import coverage from "@/content/bank-coverage.json"
import { getComparison, type ComparisonRow, type ComparisonRouteId, type ComparisonSource } from "./comparisons"

/** The page's copy namespace, under `lp`. */
export const PORTUGAL_APPS_NS = "portugalApps"

/** The rows a comparison page also has: label and WonderMoney's cell are `lp.comparison.rows.<row>`. */
const SHARED_ROWS = ["platforms", "budgeting"] as const satisfies ReadonlyArray<ComparisonRow>

type SharedRow = (typeof SHARED_ROWS)[number]

/** The table's rows, in the order it shows them. */
export const PORTUGAL_APPS_ROWS = [
	"price",
	"banks",
	"language",
	"local",
	"platforms",
	"budgeting",
] as const satisfies ReadonlyArray<SharedRow | "price" | "banks" | "language" | "local">

export type PortugalAppsRow = (typeof PORTUGAL_APPS_ROWS)[number]

/** The rows of the table of the banks' own apps. */
export const PORTUGAL_BANK_ROWS = ["otherBanks", "spending"] as const

export type PortugalBankRow = (typeof PORTUGAL_BANK_ROWS)[number]

/** What WonderMoney doesn't do, as full copy keys, each checked against its docs. */
export const PORTUGAL_APPS_MISSING = [
	"lp.selfHostedApps.missing.bankSetup",
	`lp.${PORTUGAL_APPS_NS}.missing.bancoCtt`,
	`lp.${PORTUGAL_APPS_NS}.missing.irs`,
	`lp.${PORTUGAL_APPS_NS}.missing.ppr`,
	"lp.selfHostedApps.missing.brokers",
	`lp.${PORTUGAL_APPS_NS}.missing.payments`,
] as const

type Checked = Readonly<{
	name: string
	/** The day everything the page says about it was last read on `sources` (YYYY-MM-DD). */
	checked: string
	/** Its own pages the statements were read on. */
	sources: ReadonlyArray<ComparisonSource>
}>

export type PortugalApp = Checked &
	Readonly<{
		/** Its copy is `lp.portugalApps.apps.<key>`. */
		key: string
		/** Its own site, for the structured data. */
		url: string
		/** Its comparison page with WonderMoney, when it has one. */
		routeId: ComparisonRouteId | null
		/** The rows its own pages don't settle: the table says so. */
		notStated: ReadonlyArray<PortugalAppsRow>
	}>

export type PortugalBankApp = Checked &
	Readonly<{
		/** Its cells are `lp.portugalApps.bankApps.<key>.<row>`. */
		key: string
		notStated: ReadonlyArray<PortugalBankRow>
	}>

/** An app that isn't in the table: `lp.portugalApps.leftOut.<key>` says why. */
export type PortugalAppLeftOut = Checked & Readonly<{ key: string; routeId: ComparisonRouteId | null }>

/** Every app but WonderMoney. */
export const PORTUGAL_APPS: ReadonlyArray<PortugalApp> = [
	{
		key: "guito",
		name: "Guito",
		url: "https://guito.app",
		routeId: null,
		notStated: [],
		checked: "2027-01-01",
		sources: [
			{ title: "Guito (in Portuguese)", url: "https://guito.app/pt" },
			{ title: "Guito: Pricing (in Portuguese)", url: "https://guito.app/pt/pricing" },
			{ title: "Guito: Supported banks (in Portuguese)", url: "https://guito.app/pt/product/supported-banks" },
			{ title: "Guito: Bank connection (in Portuguese)", url: "https://guito.app/pt/product/bank-connection" },
			{ title: "Guito: Budgets (in Portuguese)", url: "https://guito.app/pt/product/budgets" },
			{ title: "Guito: Portfolio, PPR and savings certificates (in Portuguese)", url: "https://guito.app/pt/product/portfolio" },
			{ title: "Guito on the Portuguese App Store (languages)", url: "https://apps.apple.com/pt/app/guito/id6792839142" },
			{ title: "Guito on Google Play", url: "https://play.google.com/store/apps/details?id=pt.guito.app" },
		],
	},
	{
		key: "navefi",
		name: "Navefi",
		url: "https://navefi.com",
		routeId: null,
		notStated: [],
		checked: "2027-01-01",
		sources: [
			{ title: "Navefi (in Portuguese)", url: "https://navefi.com/" },
			{ title: "Navefi: Pricing (in Portuguese)", url: "https://navefi.com/precos/" },
			{ title: "Navefi: Supported banks (in Portuguese)", url: "https://navefi.com/bancos/" },
			{ title: "Navefi: Bank sync (in Portuguese)", url: "https://navefi.com/funcionalidades/sincronizacao-bancaria/" },
			{ title: "Navefi: Budgets (in Portuguese)", url: "https://navefi.com/funcionalidades/orcamentos/" },
			{ title: "Navefi: Taxes and IRS (in Portuguese)", url: "https://navefi.com/funcionalidades/impostos-e-irs/" },
		],
	},
	{
		key: "spendee",
		name: "Spendee",
		url: "https://www.spendee.com",
		routeId: "compareSpendee",
		notStated: ["local"],
		checked: "2027-01-01",
		sources: [
			{ title: "Spendee: Pricing (Portugal)", url: "https://www.spendee.com/pt/precos/" },
			{ title: "Spendee: Banks in Portugal", url: "https://www.spendee.com/banks/pt/" },
			{ title: "Spendee on the Portuguese App Store (languages)", url: "https://apps.apple.com/pt/app/spendee-controlo-de-despesas/id635861140" },
		],
	},
	{
		key: "toshl",
		name: "Toshl",
		url: "https://toshl.com",
		routeId: "compareToshl",
		notStated: ["local"],
		checked: "2027-01-01",
		sources: [
			{ title: "Toshl: Pricing", url: "https://toshl.com/pricing/" },
			{ title: "Toshl: Bank connections (list by country, languages)", url: "https://toshl.com/bank-connections/" },
			{ title: "Toshl on the Portuguese App Store (prices, languages)", url: "https://apps.apple.com/pt/app/toshl-finance/id921590251" },
		],
	},
	{
		key: "wallet",
		name: "Wallet by BudgetBakers",
		url: "https://budgetbakers.com",
		routeId: "compareWalletBudgetbakers",
		notStated: ["local"],
		checked: "2027-01-01",
		sources: [
			{ title: "BudgetBakers: Bank sync", url: "https://budgetbakers.com/en/products/wallet/features/bank-sync/" },
			{ title: "Wallet on the Portuguese App Store (price, languages)", url: "https://apps.apple.com/pt/app/wallet-daily-budget-profit/id1032467659" },
		],
	},
]

/**
 * The banks' own apps whose pages say they show accounts at other banks. `cgd.pt` and moey!'s help
 * centre refuse automated reading, so those two are read on the App Store only.
 */
export const PORTUGAL_BANK_APPS: ReadonlyArray<PortugalBankApp> = [
	{
		key: "activoBank",
		name: "ActivoBank",
		notStated: [],
		checked: "2027-01-01",
		sources: [{ title: "ActivoBank on the Portuguese App Store", url: "https://apps.apple.com/pt/app/activobank/id344521216" }],
	},
	{
		key: "bpi",
		name: "BPI",
		notStated: [],
		checked: "2027-01-01",
		sources: [
			{ title: "BPI App on the Portuguese App Store", url: "https://apps.apple.com/pt/app/bpi-app/id1129271305" },
			{ title: "BPI: BPI App (in Portuguese)", url: "https://www.bancobpi.pt/particulares/servicos-24-7/apps/bpi-app" },
		],
	},
	{
		key: "caixadirecta",
		name: "Caixadirecta (CGD)",
		notStated: ["spending"],
		checked: "2027-01-01",
		sources: [{ title: "Caixadirecta on the Portuguese App Store", url: "https://apps.apple.com/pt/app/caixadirecta/id1369089471" }],
	},
	{
		key: "millennium",
		name: "Millennium BCP",
		notStated: [],
		checked: "2027-01-01",
		sources: [
			{ title: "Millennium: Linking accounts at other banks (in Portuguese)", url: "https://www.millenniumbcp.pt/app-millennium/associacao-contas-bancarias" },
			{ title: "Millennium on the Portuguese App Store (version notes)", url: "https://apps.apple.com/pt/app/millennium/id361329364" },
		],
	},
	{
		key: "moey",
		name: "moey!",
		notStated: [],
		checked: "2027-01-01",
		sources: [{ title: "Moey on the Portuguese App Store", url: "https://apps.apple.com/pt/app/moey-conta-100-digital/id1462060959" }],
	},
	{
		key: "novobanco",
		name: "novobanco",
		notStated: [],
		checked: "2027-01-01",
		sources: [
			{ title: "novobanco: Accounts at other banks (in Portuguese)", url: "https://www.novobanco.pt/particulares/contas/Agregar-contas-outros-bancos" },
			{ title: "novobanco on the Portuguese App Store", url: "https://apps.apple.com/pt/app/novobanco/id1523033450" },
		],
	},
	{
		key: "santander",
		name: "Santander",
		notStated: ["spending"],
		checked: "2027-01-01",
		sources: [{ title: "Santander: Open Banking (in Portuguese)", url: "https://www.santander.pt/open-banking" }],
	},
]

/** The banks whose App Store pages say nothing about accounts at other banks, for the line under the table. */
export const PORTUGAL_BANKS_WITHOUT: Checked = {
	name: "Banco CTT, Banco Montepio, Bankinter, Crédito Agrícola",
	checked: "2027-01-01",
	sources: [
		{ title: "Banco CTT on the Portuguese App Store", url: "https://apps.apple.com/pt/app/banco-ctt/id1043109521" },
		{ title: "Banco Montepio on the Portuguese App Store", url: "https://apps.apple.com/pt/app/banco-montepio/id6738487629" },
		{ title: "Bankinter on the Portuguese App Store", url: "https://apps.apple.com/pt/app/bankinter-portugal/id1090374844" },
		{ title: "Crédito Agrícola on the Portuguese App Store", url: "https://apps.apple.com/pt/app/cr%C3%A9dito-agr%C3%ADcola/id516082610" },
	],
}

export const PORTUGAL_APPS_LEFT_OUT: ReadonlyArray<PortugalAppLeftOut> = [
	{
		key: "ynab",
		name: "YNAB",
		routeId: "compareYnab",
		checked: "2027-01-01",
		sources: [{ title: "YNAB on the Portuguese App Store (subscription, languages)", url: "https://apps.apple.com/pt/app/ynab-budget-money-planner/id1010865877" }],
	},
	{
		key: "finary",
		name: "Finary",
		routeId: "compareFinary",
		checked: "2027-01-01",
		sources: [
			{ title: "Finary: Pricing", url: "https://finary.com/en/pricing" },
			{ title: "Finary on the Portuguese App Store (languages)", url: "https://apps.apple.com/pt/app/finary-budget-money-tracker/id1569413444" },
		],
	},
	{
		key: "boonzi",
		name: "Boonzi",
		routeId: null,
		checked: "2027-01-01",
		sources: [
			{ title: "Boonzi (in Portuguese)", url: "https://www.boonzi.pt/" },
			{ title: "Boonzi on the Portuguese App Store (last update)", url: "https://apps.apple.com/pt/app/boonzi-finan%C3%A7as-pessoais/id808920979" },
		],
	},
]

/** The copy key of WonderMoney's own entry under `lp.portugalApps.apps`. */
export const PORTUGAL_APPS_WONDERMONEY_KEY = "wonderMoney"

/** How many names the provider's list has for Portugal: `{{count}}` in WonderMoney's banks cell. */
export const PORTUGAL_BANK_COUNT = coverage.banks.PT.length

/** An app on the page: one of PORTUGAL_APPS, or WonderMoney, which has no entry there. */
export type PortugalAppListing = Readonly<{ key: string; name: string; competitor: PortugalApp | null }>

/** Every app in the first table, WonderMoney included, in alphabetical order. */
export function portugalAppListings(): PortugalAppListing[] {
	return [
		...PORTUGAL_APPS.map((app): PortugalAppListing => ({ key: app.key, name: app.name, competitor: app })),
		{ key: PORTUGAL_APPS_WONDERMONEY_KEY, name: "WonderMoney", competitor: null },
	].sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }))
}

const isSharedRow = (row: PortugalAppsRow): row is SharedRow => (SHARED_ROWS as ReadonlyArray<PortugalAppsRow>).includes(row)

/** The copy key of a row's label: the comparison pages' for a row they share, or the page's own. */
export function portugalAppsLabelKey(row: PortugalAppsRow): string {
	return isSharedRow(row) ? `lp.comparison.rows.${row}.label` : `lp.${PORTUGAL_APPS_NS}.rows.${row}`
}

/**
 * The copy key of an app's cell: the comparison pages' own where they have the row, this page's
 * otherwise; null when the app's own pages don't settle it.
 */
export function portugalAppsCellKey({ key, competitor }: PortugalAppListing, row: PortugalAppsRow): string | null {
	const own = `lp.${PORTUGAL_APPS_NS}.apps.${key}.rows.${row}`
	// Its budgets say which day they start on, as Navefi's do.
	if (!competitor) return row === "platforms" || row === "price" ? `lp.comparison.rows.${row}.wonderMoney` : own
	if (competitor.notStated.includes(row)) return null
	return competitor.routeId && isSharedRow(row) ? `lp.${getComparison(competitor.routeId).ns}.rows.${row}` : own
}

/** The copy key of a bank app's cell; null when its pages don't settle the row. */
export function portugalBankCellKey({ key, notStated }: PortugalBankApp, row: PortugalBankRow): string | null {
	return notStated.includes(row) ? null : `lp.${PORTUGAL_APPS_NS}.bankApps.${key}.${row}`
}

/** Everything the page cites, in the order its sources are listed. */
export const PORTUGAL_APPS_CITED: ReadonlyArray<Checked & { routeId?: ComparisonRouteId | null }> = [
	...PORTUGAL_APPS,
	...PORTUGAL_BANK_APPS,
	PORTUGAL_BANKS_WITHOUT,
	...PORTUGAL_APPS_LEFT_OUT,
]

/** The oldest `checked` date (YYYY-MM-DD) among everything the page cites. */
export function portugalAppsOldestChecked(): string {
	return PORTUGAL_APPS_CITED.map(({ checked }) => checked).reduce((oldest, date) => (date < oldest ? date : oldest))
}
