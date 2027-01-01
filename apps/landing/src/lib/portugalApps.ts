/**
 * What "The best budgeting apps in Portugal" says and where it was read: `countryApps.ts` has the
 * rules. Its copy is `lp.portugalApps`.
 */
import type { CountryApps } from "./countryApps"

export const PORTUGAL_APPS: CountryApps = {
	country: "PT",
	ns: "portugalApps",
	routeId: "pageBestAppsPortugal",
	missing: ["bankSetup", "missingBank", "irs", "ppr", "brokers", "payments"],
	apps: [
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
	],
	// `cgd.pt` and moey!'s help centre refuse automated reading, so those two are read on the App Store only.
	bankApps: [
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
	],
	banksWithout: {
		name: "Banco CTT, Banco Montepio, Bankinter, Crédito Agrícola",
		checked: "2027-01-01",
		sources: [
			{ title: "Banco CTT on the Portuguese App Store", url: "https://apps.apple.com/pt/app/banco-ctt/id1043109521" },
			{ title: "Banco Montepio on the Portuguese App Store", url: "https://apps.apple.com/pt/app/banco-montepio/id6738487629" },
			{ title: "Bankinter on the Portuguese App Store", url: "https://apps.apple.com/pt/app/bankinter-portugal/id1090374844" },
			{ title: "Crédito Agrícola on the Portuguese App Store", url: "https://apps.apple.com/pt/app/cr%C3%A9dito-agr%C3%ADcola/id516082610" },
		],
	},
	leftOut: [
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
				{ title: "Boonzi on the Portuguese App Store (last update)", url: "https://apps.apple.com/pt/app/boonzi-finan%C3%A7as-pessoais/id808920979" },
			],
		},
	],
}
