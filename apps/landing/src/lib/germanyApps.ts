/**
 * What "The best budgeting apps in Germany" says and where it was read: `countryApps.ts` has the
 * rules. Its copy is `lp.germanyApps`.
 */
import type { CountryApps } from "./countryApps"

export const GERMANY_APPS: CountryApps = {
	country: "DE",
	ns: "germanyApps",
	routeId: "pageBestAppsGermany",
	missing: ["bankSetup", "missingBank", "brokers", "payments"],
	apps: [
		{
			key: "finanzblick",
			name: "finanzblick",
			url: "https://www.buhl.de/finanzblick/",
			routeId: null,
			notStated: [],
			checked: "2027-01-01",
			sources: [
				{ title: "finanzblick: Features, price and tax link (in German)", url: "https://www.buhl.de/finanzblick/" },
				{ title: "finanzblick on the German App Store (banks, languages)", url: "https://apps.apple.com/de/app/finanzblick-online-banking/id401912744" },
				{ title: "finanzblick on Google Play", url: "https://play.google.com/store/apps/details?id=de.buhl.finanzblick" },
			],
		},
		{
			key: "finanzguru",
			name: "Finanzguru",
			url: "https://finanzguru.de",
			routeId: "compareFinanzguru",
			comparisonCells: { price: "price", banks: "europeanBanks" },
			notStated: [],
			checked: "2027-01-01",
			sources: [
				{ title: "Finanzguru: Free version and Plus (in German)", url: "https://finanzguru.de/" },
				{ title: "Finanzguru help: What Plus adds (in German)", url: "https://hilfe.finanzguru.de/de/articles/1509506" },
				{ title: "Finanzguru: Bank status (names of banks, in German)", url: "https://finanzguru.de/status" },
				{ title: "Finanzguru: Security (where it's available, Macs, in German)", url: "https://finanzguru.de/sicherheit" },
				{ title: "Finanzguru help: Approving bank access again (in German)", url: "https://hilfe.finanzguru.de/de/articles/1491970" },
				{ title: "Finanzguru help: Banks in Austria (in German)", url: "https://hilfe.finanzguru.de/de/articles/1558338" },
				{ title: "Finanzguru help: How budgets work (in German)", url: "https://hilfe.finanzguru.de/de/articles/1527874" },
				{ title: "Finanzguru on the German App Store (features, languages)", url: "https://apps.apple.com/de/app/finanzguru-konten-vertr%C3%A4ge/id1214803607" },
				{ title: "Finanzguru on Google Play", url: "https://play.google.com/store/apps/details?id=de.dwins.financeguru" },
			],
		},
		{
			key: "outbank",
			name: "Outbank",
			url: "https://outbankapp.com",
			routeId: null,
			notStated: [],
			checked: "2027-01-01",
			sources: [
				{ title: "Outbank: Pricing (in German)", url: "https://outbankapp.com/preise" },
				{ title: "Outbank on the German App Store (banks, languages)", url: "https://apps.apple.com/de/app/outbank-banking-finanzen/id1094254051" },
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
				{ title: "Spendee: Pricing (Germany, in German)", url: "https://www.spendee.com/de/preise/" },
				{ title: "Spendee: Banks in Germany", url: "https://www.spendee.com/banks/de/" },
				{ title: "Spendee on the German App Store (languages)", url: "https://apps.apple.com/de/app/spendee-haushaltsbuch-budget/id635861140" },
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
				{ title: "Toshl on the German App Store (prices, languages)", url: "https://apps.apple.com/de/app/toshl-finanzen-haushaltsbuch/id921590251" },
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
				{ title: "BudgetBakers: Bank sync (in German)", url: "https://budgetbakers.com/de/products/wallet/features/bank-sync/" },
				{ title: "Wallet on the German App Store (price, languages)", url: "https://apps.apple.com/de/app/wallet-pers%C3%B6nliche-finanzen/id1032467659" },
			],
		},
	],
	// 1822direkt and C24 Bank are read on the App Store only: C24's help site refuses automated reading.
	bankApps: [
		{
			key: "direkt1822",
			name: "1822direkt",
			notStated: ["spending"],
			checked: "2027-01-01",
			sources: [
				{ title: "1822direkt on the German App Store", url: "https://apps.apple.com/de/app/1822direkt-banking-app/id1124909265" },
			],
		},
		{
			key: "c24",
			name: "C24 Bank",
			notStated: [],
			checked: "2027-01-01",
			sources: [
				{ title: "C24 Bank on the German App Store", url: "https://apps.apple.com/de/app/c24-bank/id1497319731" },
			],
		},
		{
			key: "sparda",
			name: "Sparda-Banken",
			notStated: ["spending"],
			checked: "2027-01-01",
			sources: [
				{ title: "Sparda-Banken: Questions about the app (in German)", url: "https://www.sparda.de/app-faq" },
				{ title: "SpardaBanking on the German App Store", url: "https://apps.apple.com/de/app/spardabanking-app/id1579021169" },
			],
		},
		{
			key: "sparkasse",
			name: "Sparkassen",
			notStated: [],
			checked: "2027-01-01",
			sources: [
				{ title: "Sparkasse: Accounts at other banks (in German)", url: "https://www.sparkasse.de/pk/produkte/konten-und-karten/banking/multibanking.html" },
				{ title: "Sparkasse: Finanzplaner (in German)", url: "https://www.sparkasse.de/pk/produkte/konten-und-karten/banking/online-services/finanzplaner.html" },
				{ title: "Sparkasse on the German App Store", url: "https://apps.apple.com/de/app/sparkasse-ihre-mobile-filiale/id320599923" },
			],
		},
		{
			key: "volksbanken",
			name: "Volksbanken Raiffeisenbanken",
			notStated: [],
			checked: "2027-01-01",
			sources: [
				{ title: "Volksbanken Raiffeisenbanken: VR Banking app (in German)", url: "https://www.vr.de/privatkunden/produkte/konten-karten/banking-app.html" },
				{ title: "VR Banking on the German App Store", url: "https://apps.apple.com/de/app/vr-banking-einfach-sicher/id1505855171" },
			],
		},
	],
	// Read on the App Store only. The sites of comdirect, GLS Bank and HypoVereinsbank refuse automated
	// reading, and those of Commerzbank and ING showed no text about it without cookies.
	banksWithout: {
		name: "comdirect, Commerzbank, Consorsbank, Deutsche Bank, DKB, GLS Bank, HypoVereinsbank, ING, N26, Postbank, PSD Banken, Targobank",
		checked: "2027-01-01",
		sources: [
			{ title: "comdirect on the German App Store", url: "https://apps.apple.com/de/app/comdirect/id1275446664" },
			{ title: "Commerzbank on the German App Store", url: "https://apps.apple.com/de/app/commerzbank-banking/id366609901" },
			{ title: "Consorsbank on the German App Store", url: "https://apps.apple.com/de/app/consorsbank/id930883278" },
			{ title: "Deutsche Bank on the German App Store", url: "https://apps.apple.com/de/app/deutsche-bank/id1040475847" },
			{ title: "DKB on the German App Store", url: "https://apps.apple.com/de/app/dkb/id1473806360" },
			{ title: "GLS Bank on the German App Store", url: "https://apps.apple.com/de/app/gls-banking/id6476199045" },
			{ title: "HypoVereinsbank on the German App Store", url: "https://apps.apple.com/de/app/hvb-mobile-banking/id927914908" },
			{ title: "ING on the German App Store", url: "https://apps.apple.com/de/app/ing-deutschland/id1176527145" },
			{ title: "N26 on the German App Store", url: "https://apps.apple.com/de/app/n26-love-your-bank/id956857223" },
			{ title: "Postbank on the German App Store", url: "https://apps.apple.com/de/app/postbank/id6444706327" },
			{ title: "PSD Banken on the German App Store", url: "https://apps.apple.com/de/app/psd-banking/id1575142471" },
			{ title: "Targobank on the German App Store", url: "https://apps.apple.com/de/app/targobank-banking/id1441312370" },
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
			],
		},
		{
			key: "moneyMoney",
			name: "MoneyMoney",
			routeId: null,
			checked: "2027-01-01",
			sources: [
				{ title: "MoneyMoney: Features and price (in German)", url: "https://moneymoney-app.com/" },
			],
		},
		{
			key: "starMoney",
			name: "StarMoney",
			routeId: null,
			checked: "2027-01-01",
			sources: [
				{ title: "StarMoney on the German App Store", url: "https://apps.apple.com/de/app/starmoney-banking-finanzen/id421831717" },
			],
		},
		{
			key: "ynab",
			name: "YNAB",
			routeId: "compareYnab",
			checked: "2027-01-01",
			sources: [
				{ title: "YNAB on the German App Store (subscription, languages)", url: "https://apps.apple.com/de/app/ynab-budget-money-planner/id1010865877" },
			],
		},
	],
}
