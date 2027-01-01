/**
 * What "The best budgeting apps in France" says and where it was read: `countryApps.ts` has the
 * rules. Its copy is `lp.franceApps`.
 */
import type { CountryApps } from "./countryApps"

export const FRANCE_APPS: CountryApps = {
	country: "FR",
	ns: "franceApps",
	routeId: "pageBestAppsFrance",
	missing: ["bankSetup", "missingBank", "brokers", "payments"],
	apps: [
		{
			key: "bankin",
			name: "Bankin'",
			url: "https://bankin.com",
			routeId: "compareBankin",
			comparisonCells: { price: "price", banks: "europeanBanks" },
			notStated: [],
			checked: "2027-01-01",
			sources: [
				{ title: "Bankin': Plus and Pro (in French)", url: "https://bankin.com/fr/pluspro.html" },
				{ title: "Bankin' on the French App Store (prices, banks, languages)", url: "https://apps.apple.com/fr/app/bankin-g%C3%A9rer-son-budget/id447040033" },
				{ title: "Bankin' on Google Play (ads, cashback)", url: "https://play.google.com/store/apps/details?id=com.bankeen" },
				{ title: "Bankin': Terms of use (its website, transfers, in French)", url: "https://bankin.com/fr/cgu.html" },
			],
		},
		{
			key: "linxo",
			name: "Linxo",
			url: "https://linxo.com",
			routeId: null,
			notStated: [],
			checked: "2027-01-01",
			sources: [
				{ title: "Linxo: The app and its plans (in French)", url: "https://linxo.com/linxo-app-historique/" },
				{ title: "Linxo on the French App Store (prices, banks, languages)", url: "https://apps.apple.com/fr/app/linxo-lapp-n-1-de-budget/id440509306" },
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
				{ title: "Spendee: Pricing (France, in French)", url: "https://www.spendee.com/fr/tarifs/" },
				{ title: "Spendee: Banks in France", url: "https://www.spendee.com/banks/fr/" },
				{ title: "Spendee on the French App Store (languages)", url: "https://apps.apple.com/fr/app/spendee/id635861140" },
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
				{ title: "Toshl on the French App Store (prices, languages)", url: "https://apps.apple.com/fr/app/toshl-finances-mes-budgets/id921590251" },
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
				{ title: "BudgetBakers: Bank sync (in French)", url: "https://budgetbakers.com/fr/products/wallet/features/bank-sync/" },
				{ title: "Wallet on the French App Store (price, languages)", url: "https://apps.apple.com/fr/app/wallet-finances-argent/id1032467659" },
			],
		},
	],
	// BNP Paribas, BoursoBank, Caisse d'Epargne, Hello bank! and LCL are read on the App Store only:
	// Hello bank!'s site refuses automated reading, and LCL's page about its app no longer exists.
	bankApps: [
		{
			key: "banquePopulaire",
			name: "Banque Populaire",
			notStated: [],
			checked: "2027-01-01",
			sources: [
				{
					title: "Banque Populaire: Accounts at other banks (in French)",
					url: "https://www.banquepopulaire.fr/banque-a-distance/service-dinformation-sur-les-comptes-agregation-de-comptes/",
				},
				{ title: "Banque Populaire on the French App Store", url: "https://apps.apple.com/fr/app/banque-populaire/id408871253" },
			],
		},
		{
			key: "bnpParibas",
			name: "BNP Paribas",
			notStated: [],
			checked: "2027-01-01",
			sources: [{ title: "Mes Comptes BNP Paribas on the French App Store", url: "https://apps.apple.com/fr/app/mes-comptes-bnp-paribas/id377884617" }],
		},
		{
			key: "boursoBank",
			name: "BoursoBank",
			notStated: ["spending"],
			checked: "2027-01-01",
			sources: [{ title: "BoursoBank on the French App Store", url: "https://apps.apple.com/fr/app/boursobank/id425368900" }],
		},
		{
			key: "caisseEpargne",
			name: "Caisse d'Epargne",
			notStated: [],
			checked: "2027-01-01",
			sources: [{ title: "Banxo, Caisse d'Epargne on the French App Store", url: "https://apps.apple.com/fr/app/banxo-caisse-depargne/id402753249" }],
		},
		{
			key: "creditAgricole",
			name: "Crédit Agricole",
			notStated: [],
			checked: "2027-01-01",
			sources: [
				{ title: "Crédit Agricole: Ma Banque (in French)", url: "https://www.credit-agricole.fr/particulier/applications/ma-banque.html" },
				{ title: "Ma Banque on the French App Store", url: "https://apps.apple.com/fr/app/ma-banque/id376202925" },
			],
		},
		{
			key: "helloBank",
			name: "Hello bank!",
			notStated: ["spending"],
			checked: "2027-01-01",
			sources: [{ title: "Hello bank! on the French App Store", url: "https://apps.apple.com/fr/app/hello-bank-par-bnp-paribas/id649904321" }],
		},
		{
			key: "lcl",
			name: "LCL",
			notStated: ["spending"],
			checked: "2027-01-01",
			sources: [{ title: "Mes Comptes LCL on the French App Store", url: "https://apps.apple.com/fr/app/mes-comptes-lcl/id420923807" }],
		},
		{
			key: "societeGenerale",
			name: "Société Générale",
			notStated: [],
			checked: "2027-01-01",
			sources: [
				{
					title: "Société Générale: The app (in French)",
					url: "https://particuliers.sg.fr/essentiel_quotidien/banque_distance/services_mobiles/application-iphone-android.html",
				},
				{ title: "L'Appli SG on the French App Store", url: "https://apps.apple.com/fr/app/lappli-sg/id376991016" },
			],
		},
	],
	banksWithout: {
		name: "AXA Banque, BforBank, BRED, CCF, CIC, Crédit Mutuel, Fortuneo, La Banque Postale, Monabanq",
		checked: "2027-01-01",
		sources: [
			{ title: "AXA Banque on the French App Store", url: "https://apps.apple.com/fr/app/axa-banque/id403678192" },
			{ title: "BforBank on the French App Store", url: "https://apps.apple.com/fr/app/bforbank-banque-en-ligne/id1607839793" },
			{ title: "BRED on the French App Store", url: "https://apps.apple.com/fr/app/bred/id470182955" },
			{ title: "CCF on the French App Store", url: "https://apps.apple.com/fr/app/mes-comptes-ccf/id6446091739" },
			{ title: "CIC on the French App Store", url: "https://apps.apple.com/fr/app/cic-banque-en-ligne-compte/id1436157872" },
			{ title: "Crédit Mutuel on the French App Store", url: "https://apps.apple.com/fr/app/cr%C3%A9dit-mutuel-banque-en-ligne/id1436153712" },
			{ title: "Fortuneo on the French App Store", url: "https://apps.apple.com/fr/app/fortuneo-ma-banque-en-ligne/id385730327" },
			{
				title: "La Banque Postale: Accounts at other banks (in French)",
				url: "https://www.labanquepostale.fr/particulier/accompagner/actualites-et-conseils/actus/agregateur-comptes.html",
			},
			{ title: "Monabanq on the French App Store", url: "https://apps.apple.com/fr/app/monabanq-banque-en-ligne/id1438530400" },
		],
	},
	leftOut: [
		{
			key: "finary",
			name: "Finary",
			routeId: "compareFinary",
			checked: "2027-01-01",
			sources: [{ title: "Finary: Pricing (in French)", url: "https://finary.com/fr/pricing" }],
		},
		{
			key: "linxoLab",
			name: "Linxo Lab",
			routeId: null,
			checked: "2027-01-01",
			sources: [
				{ title: "Linxo Lab (in French)", url: "https://linxo.com/linxo-lab/" },
				{ title: "Linxo Lab on the French App Store", url: "https://apps.apple.com/fr/app/linxo-lab-budget-finances/id6478117034" },
			],
		},
		{
			key: "ynab",
			name: "YNAB",
			routeId: "compareYnab",
			checked: "2027-01-01",
			sources: [{ title: "YNAB on the French App Store (subscription, languages)", url: "https://apps.apple.com/fr/app/ynab/id1010865877" }],
		},
	],
}
