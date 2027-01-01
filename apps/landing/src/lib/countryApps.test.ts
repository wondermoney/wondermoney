import { existsSync, readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import coverage from "@/content/bank-coverage.json"
import { COMPARISON_STALE_AFTER_DAYS, daysSinceChecked, getComparison } from "./comparisons"
import {
	COUNTRY_APPS,
	COUNTRY_APPS_NS,
	COUNTRY_APPS_ROWS,
	COUNTRY_APPS_WONDERMONEY_KEY,
	COUNTRY_BANK_ROWS,
	countryAppListings,
	countryAppsCellKey,
	countryAppsCited,
	countryAppsLabelKey,
	countryAppsMissingKeys,
	countryAppsOf,
	countryAppsOldestChecked,
	countryBankCellKey,
	countryBankCount,
	type CountryAppsRow,
} from "./countryApps"
import { FRANCE_APPS } from "./franceApps"
import { GERMANY_APPS } from "./germanyApps"
import { ITALY_APPS } from "./italyApps"
import { PORTUGAL_APPS } from "./portugalApps"
import { SUPPORTED_LANGS, getLocalizedSlug, toLocalizedPath, toLocalizedPathname, type Lang } from "./routes"
import { isSitemapPage } from "./sitemap"
import { SPAIN_APPS } from "./spainApps"
import { getTranslations } from "./translations"

type Expectation = Readonly<{
	page: (typeof COUNTRY_APPS)[number]
	/** The sites and store listings that are an app's own, by name: a source anywhere else is a third party. */
	ownPages: Readonly<Record<string, ReadonlyArray<string>>>
	/** The banks WonderMoney's cell names, as the provider's list spells them. */
	banks: ReadonlyArray<string>
	/** The bank the page says WonderMoney can't link. */
	missingBank: RegExp
	/** The provider's local co-operative banks, and the least share of its list the copy's wording needs. */
	local: Readonly<{ names: RegExp; share: number }>
	/** The other apps' cells that say after how many days a bank is approved again: WonderMoney's says so too. */
	renewal: Readonly<Record<string, string>>
}>

const EXPECTED: ReadonlyArray<Expectation> = [
	{
		page: PORTUGAL_APPS,
		ownPages: {
			Guito: ["guito.app/", "apps.apple.com/pt/app/guito/", "play.google.com/store/apps/details?id=pt.guito.app"],
			Navefi: ["navefi.com/"],
			Spendee: ["www.spendee.com/", "apps.apple.com/pt/app/spendee-controlo-de-despesas/"],
			Toshl: ["toshl.com/", "apps.apple.com/pt/app/toshl-finance/"],
			"Wallet by BudgetBakers": ["budgetbakers.com/", "apps.apple.com/pt/app/wallet-daily-budget-profit/"],
			ActivoBank: ["apps.apple.com/pt/app/activobank/"],
			BPI: ["www.bancobpi.pt/", "apps.apple.com/pt/app/bpi-app/"],
			"Caixadirecta (CGD)": ["apps.apple.com/pt/app/caixadirecta/"],
			"Millennium BCP": ["www.millenniumbcp.pt/", "apps.apple.com/pt/app/millennium/"],
			"moey!": ["apps.apple.com/pt/app/moey-conta-100-digital/"],
			novobanco: ["www.novobanco.pt/", "apps.apple.com/pt/app/novobanco/"],
			Santander: ["www.santander.pt/"],
			"Banco CTT, Banco Montepio, Bankinter, Crédito Agrícola": ["apps.apple.com/pt/app/"],
			YNAB: ["apps.apple.com/pt/app/ynab-budget-money-planner/"],
			Finary: ["finary.com/", "apps.apple.com/pt/app/finary-budget-money-tracker/"],
			Boonzi: ["apps.apple.com/pt/app/boonzi-finan%C3%A7as-pessoais/"],
		},
		banks: ["Caixa Geral de Depósitos", "Banco Comercial Portugues", "novobanco", "Santander Totta", "BANCO BPI", "Caixa Económica Montepio Geral"],
		missingBank: /\bCTT\b/iu,
		local: { names: /cr[ée]dito agr[ií]cola|C\.C\.A\.M/iu, share: 0.5 },
		renewal: { navefi: "90" },
	},
	{
		page: SPAIN_APPS,
		ownPages: {
			Spendee: ["www.spendee.com/", "apps.apple.com/es/app/spendee-money-gestor-de-gastos/"],
			Tesora: ["tesora.app/", "apps.apple.com/es/app/tesora-gastos-y-patrimonio/"],
			Toshl: ["toshl.com/", "apps.apple.com/es/app/toshl-finanzas-presupuesto/"],
			"Wallet by BudgetBakers": ["budgetbakers.com/", "apps.apple.com/es/app/wallet-finanzas-personales/"],
			BBVA: ["apps.apple.com/es/app/bbva-espa%C3%B1a-banca-online/"],
			CaixaBank: ["www.caixabank.es/", "apps.apple.com/es/app/caixabanknow-tu-banco-m%C3%B3vil/"],
			ING: ["www.ing.es/", "apps.apple.com/es/app/ing-banca-m%C3%B3vil-y-finanzas/"],
			Openbank: ["www.openbank.es/"],
			Santander: ["apps.apple.com/es/app/santander-espa%C3%B1a/"],
			Unicaja: ["www.unicajabanco.es/", "apps.apple.com/es/app/unicaja-banca-online/"],
			"Abanca, Bankinter, Ibercaja, imagin, Kutxabank, Sabadell": ["apps.apple.com/es/app/"],
			Fintonic: ["www.fintonic.com/", "apps.apple.com/es/app/fintonic-ahorra-y-fin%C3%A1nciate/"],
			Finary: ["finary.com/"],
			YNAB: ["apps.apple.com/es/app/ynab-budget-money-planner/"],
			"Savi, Tally": ["apps.apple.com/es/app/savi-presupuesto-y-gastos/", "apps.apple.com/es/app/tally-control-de-gastos/"],
		},
		banks: ["BBVA", "CaixaBank", "Banco Santander", "Banco de Sabadell", "Bankinter", "Unicaja Banco", "ING Bank"],
		missingBank: /imagin/iu,
		local: { names: /rural/iu, share: 0.3 },
		renewal: { tesora: "90" },
	},
	{
		page: ITALY_APPS,
		ownPages: {
			"Fast Budget": ["fastbudget.app/", "apps.apple.com/it/app/fast-budget-gestione-spese/"],
			iDindi: ["www.idindi.it/", "apps.apple.com/it/app/idindi-soldi-e-spese/"],
			Spendee: ["www.spendee.com/", "apps.apple.com/it/app/budget-e-finanze-spendee/"],
			Toshl: ["toshl.com/", "apps.apple.com/it/app/toshl-finanze-budget-facile/"],
			"Wallet by BudgetBakers": ["budgetbakers.com/", "apps.apple.com/it/app/wallet-finanza-personale/"],
			"Banco BPM": ["www.bancobpm.it/", "apps.apple.com/it/app/youapp-banco-bpm/"],
			BBVA: ["apps.apple.com/it/app/bbva-italia-banca-online/"],
			HYPE: ["apps.apple.com/it/app/hype-carta-conto-e-app/"],
			illimity: ["apps.apple.com/it/app/illimity-banca-ifis/"],
			"Intesa Sanpaolo": ["www.intesasanpaolo.com/"],
			Sella: ["www.sella.it/", "apps.apple.com/it/app/sella/"],
			Webank: ["apps.apple.com/it/app/webank-conto-online/"],
			"BNL, BPER, Credem, Crédit Agricole, Fineco, ING, Mediolanum, Monte dei Paschi, Poste Italiane, UniCredit": ["apps.apple.com/it/app/"],
			Finary: ["finary.com/", "apps.apple.com/it/app/finary/"],
			YNAB: ["apps.apple.com/it/app/ynab/"],
		},
		banks: ["Intesa Sanpaolo", "UniCredit", "Banco BPM", "BANCA NAZIONALE DEL LAVORO S.P.A. (IN FORMA CONTRATTA BNL S.P.A.)", "BPER Banca", "FinecoBank"],
		missingBank: /poste|bancoposta|hype/iu,
		local: { names: /\bBCC\b|cooperativ|coperativo|rurale|raiffeisen/iu, share: 0.5 },
		renewal: {},
	},
	{
		page: FRANCE_APPS,
		ownPages: {
			"Bankin'": ["bankin.com/", "apps.apple.com/fr/app/bankin-g%C3%A9rer-son-budget/", "play.google.com/store/apps/details?id=com.bankeen"],
			Linxo: ["linxo.com/", "apps.apple.com/fr/app/linxo-lapp-n-1-de-budget/"],
			Spendee: ["www.spendee.com/", "apps.apple.com/fr/app/spendee/"],
			Toshl: ["toshl.com/", "apps.apple.com/fr/app/toshl-finances-mes-budgets/"],
			"Wallet by BudgetBakers": ["budgetbakers.com/", "apps.apple.com/fr/app/wallet-finances-argent/"],
			"Banque Populaire": ["www.banquepopulaire.fr/", "apps.apple.com/fr/app/banque-populaire/"],
			"BNP Paribas": ["apps.apple.com/fr/app/mes-comptes-bnp-paribas/"],
			BoursoBank: ["apps.apple.com/fr/app/boursobank/"],
			"Caisse d'Epargne": ["apps.apple.com/fr/app/banxo-caisse-depargne/"],
			"Crédit Agricole": ["www.credit-agricole.fr/", "apps.apple.com/fr/app/ma-banque/"],
			"Hello bank!": ["apps.apple.com/fr/app/hello-bank-par-bnp-paribas/"],
			LCL: ["apps.apple.com/fr/app/mes-comptes-lcl/"],
			"Société Générale": ["particuliers.sg.fr/", "apps.apple.com/fr/app/lappli-sg/"],
			"AXA Banque, BforBank, BRED, CCF, CIC, Crédit Mutuel, Fortuneo, La Banque Postale, Monabanq": ["apps.apple.com/fr/app/", "www.labanquepostale.fr/"],
			Finary: ["finary.com/"],
			"Linxo Lab": ["linxo.com/", "apps.apple.com/fr/app/linxo-lab-budget-finances/"],
			YNAB: ["apps.apple.com/fr/app/ynab/"],
		},
		banks: ["Société générale", "LCL", "Crédit Mutuel", "La Banque Postale", "Boursorama Banque"],
		missingBank: /BNP|Hello|Bforbank|Nickel/iu,
		local: { names: /cr[ée]dit agricole|banque populaire|caisse d'[ée]pargne/iu, share: 0.5 },
		renewal: {},
	},
	{
		page: GERMANY_APPS,
		ownPages: {
			finanzblick: ["www.buhl.de/", "apps.apple.com/de/app/finanzblick-online-banking/", "play.google.com/store/apps/details?id=de.buhl.finanzblick"],
			Finanzguru: ["finanzguru.de/", "hilfe.finanzguru.de/", "apps.apple.com/de/app/finanzguru-konten-vertr%C3%A4ge/", "play.google.com/store/apps/details?id=de.dwins.financeguru"],
			Outbank: ["outbankapp.com/", "apps.apple.com/de/app/outbank-banking-finanzen/"],
			Spendee: ["www.spendee.com/", "apps.apple.com/de/app/spendee-haushaltsbuch-budget/"],
			Toshl: ["toshl.com/", "apps.apple.com/de/app/toshl-finanzen-haushaltsbuch/"],
			"Wallet by BudgetBakers": ["budgetbakers.com/", "apps.apple.com/de/app/wallet-pers%C3%B6nliche-finanzen/"],
			"1822direkt": ["apps.apple.com/de/app/1822direkt-banking-app/"],
			"C24 Bank": ["apps.apple.com/de/app/c24-bank/"],
			"Sparda-Banken": ["www.sparda.de/", "apps.apple.com/de/app/spardabanking-app/"],
			Sparkassen: ["www.sparkasse.de/", "apps.apple.com/de/app/sparkasse-ihre-mobile-filiale/"],
			"Volksbanken Raiffeisenbanken": ["www.vr.de/", "apps.apple.com/de/app/vr-banking-einfach-sicher/"],
			"comdirect, Commerzbank, Consorsbank, Deutsche Bank, DKB, GLS Bank, HypoVereinsbank, ING, N26, Postbank, PSD Banken, Targobank": [
				"apps.apple.com/de/app/",
			],
			Finary: ["finary.com/"],
			MoneyMoney: ["moneymoney-app.com/"],
			StarMoney: ["apps.apple.com/de/app/starmoney-banking-finanzen/"],
			YNAB: ["apps.apple.com/de/app/ynab-budget-money-planner/"],
		},
		banks: ["Deutsche Bank", "Commerzbank", "ING", "DKB", "HypoVereinsbank", "N26", "C24"],
		missingBank: /comdirect|postbank|trade republic|1822|consors/iu,
		local: { names: /sparkasse|volksbank|raiffeisen/iu, share: 0.5 },
		renewal: {},
	},
]

/** The number words the copy uses, in lower case. */
const WORDS: Record<Lang, Record<number, string>> = {
	pt: { 5: "cinco", 6: "seis", 7: "sete", 8: "oito" },
	en: { 5: "five", 6: "six", 7: "seven", 8: "eight" },
	es: { 5: "cinco", 6: "seis", 7: "siete", 8: "ocho" },
	fr: { 5: "cinq", 6: "six", 7: "sept", 8: "huit" },
	de: { 5: "fünf", 6: "sechs", 7: "sieben", 8: "acht" },
	it: { 5: "cinque", 6: "sei", 7: "sette", 8: "otto" },
}

it("expects something of every country with a page", () => {
	expect(EXPECTED.map(({ page }) => page)).toEqual(COUNTRY_APPS)
	expect(countryAppsOf("ES")).toBe(SPAIN_APPS)
	expect(countryAppsOf("DE")).toBe(GERMANY_APPS)
})

describe.each(EXPECTED)("$page.ns", ({ page, ownPages, banks, missingBank, local, renewal }) => {
	const k = (key: string) => `lp.${page.ns}.${key}`
	const cited = countryAppsCited(page)
	const listings = countryAppListings(page)
	const app = (key: string) => listings.find((listing) => listing.key === key)!

	it.each(cited)("$name has only its own pages as sources", ({ name, sources }) => {
		expect(sources.length).toBeGreaterThan(0)
		expect(new Set(sources.map(({ url }) => url)).size).toBe(sources.length)
		for (const { url } of sources) {
			expect(ownPages[name]?.some((own) => url.startsWith(`https://${own}`)), url).toBe(true)
		}
	})

	it.each(cited)("$name was checked in the last quarter", ({ checked }) => {
		expect(checked).toMatch(/^\d{4}-\d{2}-\d{2}$/u)
		expect(daysSinceChecked(checked, new Date())).toBeLessThanOrEqual(COMPARISON_STALE_AFTER_DAYS)
	})

	it("matches the comparison pages' names", () => {
		for (const { name, routeId } of cited) if (routeId) expect(getComparison(routeId).competitor).toBe(name)
	})

	it("lists the apps, the banks and WonderMoney in alphabetical order", () => {
		const names = listings.map(({ name }) => name)
		expect(names.filter((name) => name === "WonderMoney")).toHaveLength(1)
		expect(names).toHaveLength(page.apps.length + 1)
		for (const list of [names, page.bankApps.map(({ name }) => name)]) {
			expect(list).toEqual([...list].sort((a, b) => a.localeCompare(b, "en", { sensitivity: "base" })))
		}
	})

	it("dates the page with the oldest check", () => {
		expect(countryAppsOldestChecked(page)).toBe(cited.map(({ checked }) => checked).sort()[0])
	})

	it("prints the comparison pages' cell where they have the row, and says so where an app's pages don't settle it", () => {
		const wonderMoney = app(COUNTRY_APPS_WONDERMONEY_KEY)
		expect(countryAppsCellKey(page, app("spendee"), "budgeting")).toBe("lp.compareSpendee.rows.budgeting")
		expect(countryAppsCellKey(page, app("spendee"), "price")).toBe(k("apps.spendee.rows.price"))
		expect(countryAppsCellKey(page, app("toshl"), "local")).toBeNull()
		for (const listing of listings) {
			for (const [row, compared] of Object.entries(listing.competitor?.comparisonCells ?? {})) {
				const { ns, rows } = getComparison(listing.competitor!.routeId!)
				expect(rows).toContain(compared)
				expect(countryAppsCellKey(page, listing, row as CountryAppsRow)).toBe(`lp.${ns}.rows.${compared}`)
			}
		}
		expect(countryAppsCellKey(page, wonderMoney, "price")).toBe("lp.comparison.rows.price.wonderMoney")
		expect(countryAppsCellKey(page, wonderMoney, "banks")).toBe(k("apps.wonderMoney.rows.banks"))
		expect(countryAppsCellKey(page, wonderMoney, "budgeting")).toBe(`lp.${COUNTRY_APPS_NS}.wonderMoney.budgeting`)
	})

	// WonderMoney's banks cell and the bank it can't link are true only while the provider's list says so.
	it("names only banks on the provider's list, and misses the one the page says", () => {
		const list: ReadonlyArray<string> = coverage.banks[page.country]
		expect(list).toEqual(expect.arrayContaining([...banks]))
		expect(list.filter((bank) => missingBank.test(bank))).toEqual([])
		expect(list.filter((bank) => local.names.test(bank)).length).toBeGreaterThan(list.length * local.share)
	})

	describe.each(SUPPORTED_LANGS)("the copy in %s", (locale) => {
		const t = getTranslations(locale)
		const count = countryBankCount(page)
		const copy = (
			JSON.parse(readFileSync(fileURLToPath(new URL(`../locales/${locale}/common.json`, import.meta.url)), "utf8")) as {
				lp: Record<
					string,
					{ apps: Record<string, { rows: Record<string, string> }>; bankApps: Record<string, Record<string, string>>; leftOut: Record<string, string> }
				>
			}
		).lp[page.ns]!

		it("has every text, and a cell of its own for exactly the rows it prints", () => {
			for (const key of ["metaTitle", "metaDescription", "heroTitle", "heroSubtitle", "answerBody", "tableTitle", "banksBody", "banksNote"]) {
				expect(t(k(key)).trim(), key).not.toBe("")
			}
			for (const row of COUNTRY_APPS_ROWS) expect(t(countryAppsLabelKey(page, row)).trim(), row).not.toBe("")
			expect(Object.keys(copy.apps).sort()).toEqual(listings.map(({ key }) => key).sort())
			for (const listing of listings) {
				for (const key of ["answer", "chooseIf", "skipIf"]) expect(t(k(`apps.${listing.key}.${key}`)).trim(), `${listing.key}.${key}`).not.toBe("")
				const cells = COUNTRY_APPS_ROWS.map((row) => countryAppsCellKey(page, listing, row)).filter((key) => key !== null)
				for (const key of cells) expect(t(key, { count }).trim(), key).not.toBe("")
				const prefix = k(`apps.${listing.key}.rows.`)
				const own = cells.filter((key) => key.startsWith(prefix)).map((key) => key.slice(prefix.length))
				expect(Object.keys(copy.apps[listing.key]?.rows ?? {}).sort(), listing.key).toEqual(own.sort())
			}
			expect(Object.keys(copy.bankApps).sort()).toEqual(page.bankApps.map(({ key }) => key).sort())
			for (const bank of page.bankApps) {
				const stated = COUNTRY_BANK_ROWS.filter((row) => countryBankCellKey(page, bank, row) !== null)
				expect(Object.keys(copy.bankApps[bank.key] ?? {}), bank.key).toEqual(stated)
			}
			for (const key of countryAppsMissingKeys(page)) expect(t(key).trim(), key).not.toBe("")
			expect(Object.keys(copy.leftOut).sort()).toEqual(page.leftOut.map(({ key }) => key).sort())
		})

		it("says that bank sync needs a key, how many banks the list has and when to approve access again", () => {
			expect(t(k("answerBody"))).toMatch(/Enable[ -]Banking/u)
			const own = t(k("apps.wonderMoney.rows.banks"), { count })
			expect(own).toContain(String(count))
			expect(own).toContain("180")
			for (const [key, days] of Object.entries(renewal)) expect(t(k(`apps.${key}.rows.banks`)), key).toContain(days)
		})

		it("names as many apps and banks as the tables have", () => {
			for (const key of ["metaDescription", "heroSubtitle"]) expect(t(k(key)).toLowerCase()).toContain(WORDS[locale][listings.length])
			expect(t(k("banksBody")).toLowerCase()).toContain(WORDS[locale][page.bankApps.length])
		})

		it("is served under its localized slug, in the sitemap, and keeps it when switching language", () => {
			const slug = getLocalizedSlug(page.routeId, locale)
			const path = toLocalizedPath(page.routeId, locale)
			expect(slug).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u)
			expect(path).toBe(`/${locale}/${slug}`)
			expect(isSitemapPage(`https://wonder.money${path}`)).toBe(true)
			for (const other of SUPPORTED_LANGS) expect(toLocalizedPathname(path, other)).toBe(toLocalizedPath(page.routeId, other))

			const file = readFileSync(fileURLToPath(new URL(`../pages/${locale}/${slug}.astro`, import.meta.url)), "utf8")
			expect(existsSync(fileURLToPath(new URL(`./${page.ns}.ts`, import.meta.url)))).toBe(true)
			expect(file).toContain(`from "@/lib/${page.ns}"`)
			expect(file).toContain(`<CountryAppsPage locale="${locale}"`)
		})
	})
})

describe.each(SUPPORTED_LANGS)("what every country's page says alike in %s", (locale) => {
	const t = getTranslations(locale)
	const shared = (key: string) => t(`lp.${COUNTRY_APPS_NS}.${key}`)

	it("has every text, and says that WonderMoney wrote the page", () => {
		for (const key of [
			"answerTitle", "textsTitle", "chooseOther", "chooseUs", "missingTitle", "sourcesNote", "linkLine", "banksTitle",
			...COUNTRY_BANK_ROWS.map((row) => `bankRows.${row}`),
		]) {
			expect(shared(key).trim(), key).not.toBe("")
		}
		expect(shared("disclosure")).toContain("WonderMoney")
		expect(t(`lp.${COUNTRY_APPS_NS}.tableSubtitle`, { date: "DATE" })).toContain("DATE")
	})
})
