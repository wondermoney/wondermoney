/**
 * "The best budgeting apps for Europe" (`pageBestBudgetingApps`), drawn by
 * `src/components/pages/BestBudgetingAppsPage.astro`. It is built from the comparison registry
 * (`comparisons.ts`) and the comparison pages' own table cells, so the roundup and the comparison
 * pages can't disagree:
 *
 * - it lists WonderMoney and every comparison with a `roundupGroup`: the competitors someone living
 *   in Europe can budget with. It leaves the others out with one line each
 *   (`lp.bestBudgetingApps.leftOut.<ns>`);
 * - it groups them by what each does best (`roundupGroup`, backed by the comparison's `ahead` rows),
 *   in ROUNDUP_GROUPS order and alphabetically within a group, never ranked;
 * - its table prints the comparison pages' cells for ROUNDUP_TABLE_ROWS, with a shorter price where
 *   the comparison asks for one (`shortRoundupPrice`), and the oldest `checked` date among the
 *   comparisons it uses.
 *
 * Its own copy is the criteria, the group headings and one "best for" and one "pick something else
 * if" line per app (`lp.bestBudgetingApps.apps.<ns>`), each restating facts from that app's
 * comparison page, never new ones. A new comparison shows up here once it has those two lines.
 */
import {
	COMPARISON_ROUTE_IDS,
	ROUNDUP_GROUPS,
	getComparison,
	type ComparisonRow,
	type ComparisonRouteId,
	type RoundupGroup,
} from "./comparisons"

/** The roundup's copy namespace, under `lp`. */
export const ROUNDUP_NS = "bestBudgetingApps"

/**
 * WonderMoney's own group: open source under the AGPL, at wonder.money or on your own server
 * (`lp.comparison.rows.openSource` and `.hosting`).
 */
export const WONDERMONEY_ROUNDUP_GROUP: RoundupGroup = "openSource"

/** The copy key of WonderMoney's entry under `lp.bestBudgetingApps.apps`. */
export const WONDERMONEY_KEY = "wonderMoney"

/** The comparison rows the summary table shows, one per criterion the page states. */
export const ROUNDUP_TABLE_ROWS = [
	"price",
	"openSource",
	"hosting",
	"platforms",
	"europeanBanks",
	"budgeting",
	"investments",
	"multiCurrency",
] as const satisfies ReadonlyArray<ComparisonRow>

export type RoundupApp = Readonly<{
	/** WONDERMONEY_KEY, or the comparison's namespace: its copy is `lp.bestBudgetingApps.apps.<key>`. */
	key: string
	name: string
	group: RoundupGroup
	/** The app's comparison page with WonderMoney; null for WonderMoney itself. */
	routeId: ComparisonRouteId | null
}>

const WONDERMONEY: RoundupApp = { key: WONDERMONEY_KEY, name: "WonderMoney", group: WONDERMONEY_ROUNDUP_GROUP, routeId: null }

const byName = (a: RoundupApp, b: RoundupApp) => a.name.localeCompare(b.name, "en", { sensitivity: "base" })

/** The comparisons the roundup uses: those whose competitor someone living in Europe can budget with. */
export function roundupComparisons(): ComparisonRouteId[] {
	return COMPARISON_ROUTE_IDS.filter((routeId) => getComparison(routeId).roundupGroup !== null)
}

/** The comparisons it leaves out, each with a line saying why. */
export function leftOutComparisons(): ComparisonRouteId[] {
	return COMPARISON_ROUTE_IDS.filter((routeId) => getComparison(routeId).roundupGroup === null)
}

/** Every app the roundup lists, WonderMoney included, in alphabetical order. */
export function roundupApps(): RoundupApp[] {
	const competitors = roundupComparisons().map((routeId): RoundupApp => {
		const { ns, competitor, roundupGroup } = getComparison(routeId)
		if (!roundupGroup) throw new Error(`${routeId} has no roundupGroup`)
		return { key: ns, name: competitor, group: roundupGroup, routeId }
	})
	return [...competitors, WONDERMONEY].sort(byName)
}

/** The groups in ROUNDUP_GROUPS order, each with its apps in alphabetical order; empty ones left out. */
export function roundupGroups(): Array<Readonly<{ group: RoundupGroup; apps: RoundupApp[] }>> {
	const apps = roundupApps()
	return ROUNDUP_GROUPS.map((group) => ({ group, apps: apps.filter((app) => app.group === group) })).filter(
		({ apps: inGroup }) => inGroup.length > 0,
	)
}

/** The oldest `checked` date (YYYY-MM-DD) among the comparisons the roundup uses. */
export function oldestChecked(): string {
	const dates = roundupComparisons().map((routeId) => getComparison(routeId).checked)
	if (dates.length === 0) throw new Error("The roundup uses no comparison")
	return dates.reduce((oldest, date) => (date < oldest ? date : oldest))
}

/**
 * The copy key of an app's cell in a table row: WonderMoney's shared cell, or the comparison
 * page's own, or the roundup's shorter price (`shortRoundupPrice`); null when that page leaves the
 * row out because the competitor's pages don't settle it.
 */
export function roundupCellKey(app: RoundupApp, row: ComparisonRow): string | null {
	if (!app.routeId) return `lp.comparison.rows.${row}.wonderMoney`
	const { ns, rows, shortRoundupPrice } = getComparison(app.routeId)
	if (row === "price" && shortRoundupPrice) return `lp.${ROUNDUP_NS}.apps.${ns}.price`
	return (rows as ReadonlyArray<ComparisonRow>).includes(row) ? `lp.${ns}.rows.${row}` : null
}
