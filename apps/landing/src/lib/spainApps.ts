/**
 * What "The best budgeting apps in Spain" says and where it was read: `countryApps.ts` has the
 * rules. Its copy is `lp.spainApps`.
 */
import type { CountryApps } from "./countryApps"

export const SPAIN_APPS: CountryApps = {
	country: "ES",
	ns: "spainApps",
	routeId: "pageBestAppsSpain",
	missing: ["bankSetup", "missingBank", "brokers", "homeValue", "payments"],
	apps: [
		{
			key: "spendee",
			name: "Spendee",
			url: "https://www.spendee.com",
			routeId: "compareSpendee",
			notStated: ["local"],
			checked: "2027-01-01",
			sources: [
				{ title: "Spendee: Pricing (Spain, in Spanish)", url: "https://www.spendee.com/es/precios/" },
				{ title: "Spendee: Banks in Spain", url: "https://www.spendee.com/banks/es/" },
				{ title: "Spendee on the Spanish App Store (languages)", url: "https://apps.apple.com/es/app/spendee-money-gestor-de-gastos/id635861140" },
			],
		},
		{
			key: "tesora",
			name: "Tesora",
			url: "https://tesora.app",
			routeId: null,
			notStated: [],
			checked: "2027-01-01",
			sources: [
				{ title: "Tesora (in Spanish)", url: "https://tesora.app/" },
				{ title: "Tesora help: Your account (price, in Spanish)", url: "https://tesora.app/ayuda/tu-cuenta" },
				{ title: "Tesora help: Banks and brokers (in Spanish)", url: "https://tesora.app/ayuda/bancos" },
				{ title: "Tesora help: Connecting your bank (in Spanish)", url: "https://tesora.app/ayuda/conectar-banco" },
				{ title: "Tesora help: Budget (in Spanish)", url: "https://tesora.app/ayuda/presupuesto" },
				{ title: "Tesora on the Spanish App Store (languages)", url: "https://apps.apple.com/es/app/tesora-gastos-y-patrimonio/id6822267169" },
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
				{ title: "Toshl on the Spanish App Store (prices, languages)", url: "https://apps.apple.com/es/app/toshl-finanzas-presupuesto/id921590251" },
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
				{ title: "BudgetBakers: Bank sync (in Spanish)", url: "https://budgetbakers.com/es/products/wallet/features/bank-sync/" },
				{ title: "Wallet on the Spanish App Store (price, languages)", url: "https://apps.apple.com/es/app/wallet-finanzas-personales/id1032467659" },
			],
		},
	],
	// `bbva.es`, `bankinter.com` and `bancsabadell.com` refuse automated reading, so those banks are
	// read on the App Store only.
	bankApps: [
		{
			key: "bbva",
			name: "BBVA",
			notStated: [],
			checked: "2027-01-01",
			sources: [{ title: "BBVA on the Spanish App Store", url: "https://apps.apple.com/es/app/bbva-espa%C3%B1a-banca-online/id325813155" }],
		},
		{
			key: "caixaBank",
			name: "CaixaBank",
			notStated: [],
			checked: "2027-01-01",
			sources: [
				{ title: "CaixaBank: PSD2 and your rights (in Spanish)", url: "https://www.caixabank.es/particular/seguridad/psd2-mas-derechos_es.html" },
				{ title: "CaixaBankNow on the Spanish App Store", url: "https://apps.apple.com/es/app/caixabanknow-tu-banco-m%C3%B3vil/id318806094" },
			],
		},
		{
			key: "ing",
			name: "ING",
			notStated: [],
			checked: "2027-01-01",
			sources: [
				{ title: "ING: Questions about accounts at other banks (in Spanish)", url: "https://www.ing.es/preguntas-frecuentes/agregacion" },
				{ title: "ING on the Spanish App Store", url: "https://apps.apple.com/es/app/ing-banca-m%C3%B3vil-y-finanzas/id774858627" },
			],
		},
		{
			key: "openbank",
			name: "Openbank",
			notStated: [],
			checked: "2027-01-01",
			sources: [
				{ title: "Openbank: Accounts at other banks (in Spanish)", url: "https://www.openbank.es/agregador-cuentas/" },
				{ title: "Openbank: Spending by category (in Spanish)", url: "https://www.openbank.es/gestor-finanzas-personales" },
			],
		},
		{
			key: "santander",
			name: "Santander",
			notStated: [],
			checked: "2027-01-01",
			sources: [{ title: "Santander on the Spanish App Store", url: "https://apps.apple.com/es/app/santander-espa%C3%B1a/id408043474" }],
		},
		{
			key: "unicaja",
			name: "Unicaja",
			notStated: [],
			checked: "2027-01-01",
			sources: [
				{ title: "Unicaja: Accounts at other banks (in Spanish)", url: "https://www.unicajabanco.es/es/particulares/cuentas-y-tarjetas/cuentas/agregador-financiero" },
				{ title: "Unicaja on the Spanish App Store", url: "https://apps.apple.com/es/app/unicaja-banca-online/id1467197366" },
			],
		},
	],
	banksWithout: {
		name: "Abanca, Bankinter, Ibercaja, imagin, Kutxabank, Sabadell",
		checked: "2027-01-01",
		sources: [
			{ title: "Abanca on the Spanish App Store", url: "https://apps.apple.com/es/app/abanca-banca-m%C3%B3vil/id1542078962" },
			{ title: "Bankinter on the Spanish App Store", url: "https://apps.apple.com/es/app/bankinter-m%C3%B3vil/id356160865" },
			{ title: "Ibercaja on the Spanish App Store", url: "https://apps.apple.com/es/app/ibercaja/id515972019" },
			{ title: "imagin on the Spanish App Store", url: "https://apps.apple.com/es/app/imagin-banco-m%C3%B3vil-y-finanzas/id1069665204" },
			{ title: "Kutxabank on the Spanish App Store", url: "https://apps.apple.com/es/app/kutxabank/id820843957" },
			{ title: "Sabadell on the Spanish App Store", url: "https://apps.apple.com/es/app/app-banco-sabadell/id347887638" },
		],
	},
	leftOut: [
		{
			key: "fintonic",
			name: "Fintonic",
			routeId: null,
			checked: "2027-01-01",
			sources: [
				{ title: "Fintonic (in Spanish)", url: "https://www.fintonic.com/" },
				{ title: "Fintonic: Products (in Spanish)", url: "https://www.fintonic.com/es-ES/productos-servicios/" },
				{ title: "Fintonic on the Spanish App Store", url: "https://apps.apple.com/es/app/fintonic-ahorra-y-fin%C3%A1nciate/id672220319" },
			],
		},
		{
			key: "finary",
			name: "Finary",
			routeId: "compareFinary",
			checked: "2027-01-01",
			sources: [{ title: "Finary: Pricing", url: "https://finary.com/en/pricing" }],
		},
		{
			key: "ynab",
			name: "YNAB",
			routeId: "compareYnab",
			checked: "2027-01-01",
			sources: [{ title: "YNAB on the Spanish App Store (subscription, languages)", url: "https://apps.apple.com/es/app/ynab-budget-money-planner/id1010865877" }],
		},
		{
			key: "byHand",
			name: "Savi, Tally",
			routeId: null,
			checked: "2027-01-01",
			sources: [
				{ title: "Savi on the Spanish App Store", url: "https://apps.apple.com/es/app/savi-presupuesto-y-gastos/id6752724964" },
				{ title: "Tally on the Spanish App Store", url: "https://apps.apple.com/es/app/tally-control-de-gastos/id6768200630" },
			],
		},
	],
}
