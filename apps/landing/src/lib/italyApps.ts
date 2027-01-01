/**
 * What "The best budgeting apps in Italy" says and where it was read: `countryApps.ts` has the
 * rules. Its copy is `lp.italyApps`.
 */
import type { CountryApps } from "./countryApps"

export const ITALY_APPS: CountryApps = {
	country: "IT",
	ns: "italyApps",
	routeId: "pageBestAppsItaly",
	missing: ["bankSetup", "missingBank", "brokers", "payments"],
	apps: [
		{
			key: "fastBudget",
			name: "Fast Budget",
			url: "https://fastbudget.app",
			routeId: null,
			notStated: [],
			checked: "2027-01-01",
			sources: [
				{ title: "Fast Budget (prices, in Italian)", url: "https://fastbudget.app/localized/it" },
				{ title: "Fast Budget: Banks by country", url: "https://fastbudget.app/bank-sync" },
				{ title: "Fast Budget help: Bank sync (in Italian)", url: "https://fastbudget.app/localized/it/faq/answer/bank/faq-bank-sync" },
				{ title: "Fast Budget help: Plans (in Italian)", url: "https://fastbudget.app/localized/it/faq/answer/purchases/faq-purchases-and-subscriptions" },
				{ title: "Fast Budget help: Budgets (in Italian)", url: "https://fastbudget.app/localized/it/faq/answer/budgets/faq-budgets-guide" },
				{ title: "Fast Budget help: Several devices (in Italian)", url: "https://fastbudget.app/localized/it/faq/answer/sync/faq-sync" },
				{ title: "Fast Budget on the Italian App Store (languages)", url: "https://apps.apple.com/it/app/fast-budget-gestione-spese/id1178825025" },
			],
		},
		{
			key: "idindi",
			name: "iDindi",
			url: "https://www.idindi.it",
			routeId: null,
			notStated: [],
			checked: "2027-01-01",
			sources: [
				{ title: "iDindi", url: "https://www.idindi.it/" },
				{ title: "iDindi on the Italian App Store (prices, devices, languages)", url: "https://apps.apple.com/it/app/idindi-soldi-e-spese/id342015062" },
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
				{ title: "Spendee: Pricing (Italy, in Italian)", url: "https://www.spendee.com/it/prezzi/" },
				{ title: "Spendee: Banks in Italy", url: "https://www.spendee.com/banks/it/" },
				{ title: "Spendee on the Italian App Store (languages)", url: "https://apps.apple.com/it/app/budget-e-finanze-spendee/id635861140" },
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
				{ title: "Toshl on the Italian App Store (prices, languages)", url: "https://apps.apple.com/it/app/toshl-finanze-budget-facile/id921590251" },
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
				{ title: "BudgetBakers: Bank sync (in Italian)", url: "https://budgetbakers.com/it/products/wallet/features/bank-sync/" },
				{ title: "Wallet on the Italian App Store (price, languages)", url: "https://apps.apple.com/it/app/wallet-finanza-personale/id1032467659" },
			],
		},
	],
	// `bbva.it`, `unicredit.it` and illimity's site refuse automated reading, so those banks are read
	// on the App Store only.
	bankApps: [
		{
			key: "bancoBpm",
			name: "Banco BPM",
			notStated: [],
			checked: "2027-01-01",
			sources: [
				{ title: "Banco BPM: YouApp (in Italian)", url: "https://www.bancobpm.it/privati/conti/servizi-digitali/youapp/" },
				{ title: "YouApp on the Italian App Store", url: "https://apps.apple.com/it/app/youapp-banco-bpm/id739705959" },
			],
		},
		{
			key: "bbva",
			name: "BBVA",
			notStated: [],
			checked: "2027-01-01",
			sources: [{ title: "BBVA on the Italian App Store", url: "https://apps.apple.com/it/app/bbva-italia-banca-online/id1536949050" }],
		},
		{
			key: "hype",
			name: "HYPE",
			notStated: ["spending"],
			checked: "2027-01-01",
			sources: [{ title: "HYPE on the Italian App Store", url: "https://apps.apple.com/it/app/hype-carta-conto-e-app/id943405905" }],
		},
		{
			key: "illimity",
			name: "illimity",
			notStated: ["spending"],
			checked: "2027-01-01",
			sources: [{ title: "illimity Banca Ifis on the Italian App Store", url: "https://apps.apple.com/it/app/illimity-banca-ifis/id6766484085" }],
		},
		{
			key: "intesa",
			name: "Intesa Sanpaolo",
			notStated: [],
			checked: "2027-01-01",
			sources: [
				{
					title: "Intesa Sanpaolo: XME Banks (in Italian)",
					url: "https://www.intesasanpaolo.com/it/persone-e-famiglie/tutti-i-giorni/identita-digitale/collega-le-tue-banche.html",
				},
			],
		},
		{
			key: "sella",
			name: "Sella",
			notStated: [],
			checked: "2027-01-01",
			sources: [
				{ title: "Sella: The app (in Italian)", url: "https://www.sella.it/banca-on-line/app-sella" },
				{ title: "Sella on the Italian App Store", url: "https://apps.apple.com/it/app/sella/id296150383" },
			],
		},
		{
			key: "webank",
			name: "Webank",
			notStated: [],
			checked: "2027-01-01",
			sources: [{ title: "Webank on the Italian App Store", url: "https://apps.apple.com/it/app/webank-conto-online/id306283651" }],
		},
	],
	banksWithout: {
		name: "BNL, BPER, Credem, Crédit Agricole, Fineco, ING, Mediolanum, Monte dei Paschi, Poste Italiane, UniCredit",
		checked: "2027-01-01",
		sources: [
			{ title: "BNL on the Italian App Store", url: "https://apps.apple.com/it/app/bnl/id578969149" },
			{ title: "BPER on the Italian App Store", url: "https://apps.apple.com/it/app/bper/id554965344" },
			{ title: "Credem on the Italian App Store", url: "https://apps.apple.com/it/app/credem-banca-per-privati/id441187556" },
			{ title: "Crédit Agricole on the Italian App Store", url: "https://apps.apple.com/it/app/cr%C3%A9dit-agricole-italia/id1502700297" },
			{ title: "Fineco on the Italian App Store", url: "https://apps.apple.com/it/app/fineco-home-banking-e-trading/id405225581" },
			{ title: "ING on the Italian App Store", url: "https://apps.apple.com/it/app/ing-italia-banca-online/id6479606116" },
			{ title: "Mediolanum on the Italian App Store", url: "https://apps.apple.com/it/app/mediolanum/id412610547" },
			{ title: "Monte dei Paschi on the Italian App Store", url: "https://apps.apple.com/it/app/banca-mps/id366805842" },
			{ title: "Poste Italiane on the Italian App Store", url: "https://apps.apple.com/it/app/poste-italiane/id781421802" },
			{ title: "UniCredit on the Italian App Store", url: "https://apps.apple.com/it/app/mobile-banking-unicredit/id396670008" },
		],
	},
	leftOut: [
		{
			key: "finary",
			name: "Finary",
			routeId: "compareFinary",
			checked: "2027-01-01",
			sources: [
				{ title: "Finary: Pricing", url: "https://finary.com/en/pricing" },
				{ title: "Finary on the Italian App Store (languages)", url: "https://apps.apple.com/it/app/finary/id1569413444" },
			],
		},
		{
			key: "ynab",
			name: "YNAB",
			routeId: "compareYnab",
			checked: "2027-01-01",
			sources: [{ title: "YNAB on the Italian App Store (subscription, languages)", url: "https://apps.apple.com/it/app/ynab/id1010865877" }],
		},
		{
			key: "byHand",
			name: "Foresight, I Miei Soldi Deluxe",
			routeId: null,
			checked: "2027-01-01",
			sources: [
				{ title: "Foresight on the Italian App Store", url: "https://apps.apple.com/it/app/foresight-finanze-personali/id6787131429" },
				{ title: "I Miei Soldi Deluxe on the Italian App Store", url: "https://apps.apple.com/it/app/i-miei-soldi-deluxe/id611717629" },
			],
		},
	],
}
