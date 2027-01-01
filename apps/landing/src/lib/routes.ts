import {
	SUPPORTED_LANGS,
	type Lang,
	toLang,
} from "./i18nLocale.ts"

type LocalizedSlugByLang = Record<Lang, string>

export const BANK_COUNTRY_SLUGS = {
	PT: { en: "portugal", es: "portugal", pt: "portugal", it: "portogallo", de: "portugal", fr: "portugal" },
	ES: { en: "spain", es: "espana", pt: "espanha", it: "spagna", de: "spanien", fr: "espagne" },
	IT: { en: "italy", es: "italia", pt: "italia", it: "italia", de: "italien", fr: "italie" },
	FR: { en: "france", es: "francia", pt: "franca", it: "francia", de: "frankreich", fr: "france" },
	DE: { en: "germany", es: "alemania", pt: "alemanha", it: "germania", de: "deutschland", fr: "allemagne" },
} satisfies Record<string, LocalizedSlugByLang>

export type BankCountry = keyof typeof BANK_COUNTRY_SLUGS
export const BANK_COUNTRIES = Object.keys(BANK_COUNTRY_SLUGS) as BankCountry[]

export function bankDirectoryPath(country: BankCountry, lang: Lang) {
	return `/${lang}/learn/banks/${BANK_COUNTRY_SLUGS[country][lang]}`
}

const ROUTE_SLUGS = {
	pageResources: {
	
		pt: "recursos",
		en: "resources",
		es: "recursos",
		fr: "ressources",
		de: "ressourcen",
		it: "risorse",
	},
	pageSavingsGuide: {
	
		pt: "onde-guardar-poupancas",
		en: "where-to-keep-savings-portugal",
		es: "donde-guardar-ahorros-portugal",
		fr: "ou-placer-epargne-portugal",
		de: "wo-ersparnisse-anlegen-portugal",
		it: "dove-tenere-risparmi-portogallo",
	},
	resourcePodcasts: {
	
		pt: "podcasts-financas-pessoais",
		en: "personal-finance-podcasts",
		es: "podcasts-finanzas-personales",
		fr: "podcasts-finances-personnelles",
		de: "finanz-podcasts",
		it: "podcast-finanza-personale",
	},
	resourceNewsletters: {
	
		pt: "newsletters-financas-pessoais",
		en: "personal-finance-newsletters",
		es: "newsletters-finanzas-personales",
		fr: "newsletters-finances-personnelles",
		de: "finanz-newsletter",
		it: "newsletter-finanza-personale",
	},
	resourceYoutube: {
	
		pt: "canais-youtube-financas-pessoais",
		en: "personal-finance-youtube-channels",
		es: "canales-youtube-finanzas-personales",
		fr: "chaines-youtube-finances-personnelles",
		de: "finanz-youtube-kanaele",
		it: "canali-youtube-finanza-personale",
	},
	resourceBooks: {
	
		pt: "livros-financas-pessoais",
		en: "personal-finance-books",
		es: "libros-finanzas-personales",
		fr: "livres-finances-personnelles",
		de: "finanzbuecher",
		it: "libri-finanza-personale",
	},
	resourceCourses: {
	
		pt: "cursos-literacia-financeira",
		en: "financial-education-courses",
		es: "cursos-educacion-financiera",
		fr: "formations-education-financiere",
		de: "finanzbildung-kurse",
		it: "corsi-educazione-finanziaria",
	},
	resourceForums: {
	
		pt: "foruns-financas-pessoais",
		en: "personal-finance-forums",
		es: "foros-finanzas-personales",
		fr: "forums-finances-personnelles",
		de: "finanz-foren",
		it: "forum-finanza-personale",
	},
	resourceEvents: {
	
		pt: "eventos-literacia-financeira",
		en: "financial-education-events",
		es: "eventos-educacion-financiera",
		fr: "evenements-education-financiere",
		de: "finanzbildung-veranstaltungen",
		it: "eventi-educazione-finanziaria",
	},
	pagePricing: {
	
		pt: "precos",
		en: "pricing",
		es: "precios",
		fr: "tarifs",
		de: "preise",
		it: "prezzi",
	},
	pageAbout: {
	
		pt: "sobre",
		en: "about",
		es: "acerca",
		fr: "a-propos",
		de: "uber-uns",
		it: "chi-siamo",
	},
	pageSupportUs: {
		pt: "apoiar",
		en: "support-us",
		es: "apoyar",
		fr: "soutenir",
		de: "unterstuetzen",
		it: "sostieni",
	},
	pageGuidedStart: {
	
		pt: "por-onde-comecar",
		en: "where-to-start",
		es: "por-donde-empezar",
		fr: "par-ou-commencer",
		de: "wo-anfangen",
		it: "da-dove-iniziare",
	},
	pageEtfTracker: {
	
		pt: "rastreador-etf",
		en: "etf-tracker",
		es: "rastreador-etf",
		fr: "suivi-etf",
		de: "etf-tracker",
		it: "tracker-etf",
	},
	pagePortfolioTracker: {
	
		pt: "rastreador-carteira",
		en: "portfolio-tracker",
		es: "rastreador-cartera",
		fr: "suivi-portefeuille",
		de: "portfolio-tracker",
		it: "tracker-portafoglio",
	},
	pageNetWorthTracker: {
	
		pt: "rastreador-patrimonio-liquido",
		en: "net-worth-tracker",
		es: "rastreador-patrimonio-neto",
		fr: "suivi-patrimoine-net",
		de: "nettovermogen-tracker",
		it: "tracker-patrimonio-netto",
	},
	pageFireCalculator: {
	
		pt: "calculadora-fire",
		en: "fire-calculator",
		es: "calculadora-fire",
		fr: "calculateur-fire",
		de: "fire-rechner",
		it: "calcolatore-fire",
	},
	pageHowToCalculateNetWorth: {
	
		pt: "como-calcular-patrimonio-liquido",
		en: "how-to-calculate-net-worth",
		es: "como-calcular-patrimonio-neto",
		fr: "comment-calculer-patrimoine-net",
		de: "nettovermoegen-berechnen",
		it: "come-calcolare-patrimonio-netto",
	},
	alternativaExcel: {
	
		pt: "alternativa-excel",
		en: "excel-alternative",
		es: "alternativa-excel",
		fr: "alternative-excel",
		de: "excel-alternative",
		it: "alternativa-excel",
	},
	appFinancasPortugal: {
	
		pt: "app-financas-portugal",
		en: "personal-finance-app-portugal",
		es: "app-finanzas-personales",
		fr: "app-finances-personnelles",
		de: "persoenliche-finanz-app",
		it: "app-finanze-personali",
	},
	controloGastos: {
	
		pt: "controlo-gastos",
		en: "expense-tracker",
		es: "control-gastos",
		fr: "suivi-depenses",
		de: "ausgaben-verfolgen",
		it: "controllo-spese",
	},
	gestaoFinanceira: {
	
		pt: "gestao-financeira",
		en: "personal-financial-management",
		es: "gestion-financiera",
		fr: "gestion-financiere",
		de: "finanzverwaltung",
		it: "gestione-finanziaria",
	},
	guideMoneyCheckin: {
	
		pt: "guia-verificacao-patrimonio-10-minutos",
		en: "10-minute-net-worth-check-in-guide",
		es: "guia-patrimonio-neto-10-minutos",
		fr: "guide-patrimoine-net-10-minutes",
		de: "leitfaden-nettovermoegen-10-minuten",
		it: "guida-patrimonio-netto-10-minuti",
	},
	featureAccounts: {
	
		pt: "contas",
		en: "accounts",
		es: "cuentas",
		fr: "comptes",
		de: "konten",
		it: "conti",
	},
	featureNetWorth: {
	
		pt: "patrimonio-liquido",
		en: "net-worth",
		es: "patrimonio-neto",
		fr: "patrimoine-net",
		de: "nettovermoegen",
		it: "patrimonio-netto",
	},
	featureFinancialMarkets: {
	
		pt: "mercados-financeiros",
		en: "financial-markets",
		es: "mercados-financieros",
		fr: "marches-financiers",
		de: "finanzmaerkte",
		it: "mercati-finanziari",
	},
	featureGoals: {
	
		pt: "metas",
		en: "goals",
		es: "metas",
		fr: "objectifs",
		de: "ziele",
		it: "obiettivi",
	},
	featureCredits: {
	
		pt: "emprestimos",
		en: "loans",
		es: "prestamos",
		fr: "prets",
		de: "kredite",
		it: "prestiti",
	},
	featureBudgeting: {
	
		pt: "orcamentos",
		en: "budgeting",
		es: "presupuestos",
		fr: "budgetisation",
		de: "budgetierung",
		it: "budgeting",
	},
	featureCategorization: {
	
		pt: "categorizacao",
		en: "categorization",
		es: "categorizacion",
		fr: "categorisation",
		de: "kategorisierung",
		it: "categorizzazione",
	},
	featurePrivacy: {
	
		pt: "privacidade",
		en: "privacy",
		es: "privacidad",
		fr: "confidentialite",
		de: "datenschutz",
		it: "privacy",
	},
	featurePortfolio: {
	
		pt: "carteira",
		en: "portfolio",
		es: "cartera",
		fr: "portefeuille",
		de: "portfolio",
		it: "portafoglio",
	},
	featureReports: {
	
		pt: "relatorios",
		en: "reports",
		es: "informes",
		fr: "rapports",
		de: "berichte",
		it: "report",
	},
	featureHousehold: {
	
		pt: "agregado-familiar",
		en: "household",
		es: "hogar",
		fr: "foyer",
		de: "haushalt",
		it: "nucleo-familiare",
	},
	featureImports: {
	
		pt: "importacao",
		en: "import",
		es: "importacion",
		fr: "importation",
		de: "import",
		it: "importazione",
	},
	featureRecurring: {
	
		pt: "pagamentos-recorrentes",
		en: "recurring-payments",
		es: "pagos-recurrentes",
		fr: "paiements-recurrents",
		de: "wiederkehrende-zahlungen",
		it: "pagamenti-ricorrenti",
	},
	featureAssistant: {
	
		pt: "assistente-ia",
		en: "ai-assistant",
		es: "asistente-ia",
		fr: "assistant-ia",
		de: "ki-assistent",
		it: "assistente-ia",
	},
	featureMultiCurrency: {
	
		pt: "multimoeda",
		en: "multi-currency",
		es: "multidivisa",
		fr: "multidevise",
		de: "mehrere-waehrungen",
		it: "multivaluta",
	},
	featureSelfHosting: {
	
		pt: "alojamento-proprio",
		en: "self-hosting",
		es: "autoalojamiento",
		fr: "auto-hebergement",
		de: "selbst-hosten",
		it: "self-hosting",
	},
	toolCompoundInterest: {
	
		pt: "juros-compostos",
		en: "compound-interest-calculator",
		es: "interes-compuesto",
		fr: "interets-composes",
		de: "zinseszins-rechner",
		it: "interesse-composto",
	},
	toolNetWorth: {
	
		pt: "patrimonio-liquido",
		en: "net-worth-calculator",
		es: "patrimonio-neto",
		fr: "patrimoine-net",
		de: "nettovermogen-rechner",
		it: "patrimonio-netto",
	},
	toolSavingsRate: {
	
		pt: "taxa-poupanca",
		en: "savings-rate-calculator",
		es: "tasa-ahorro",
		fr: "taux-epargne",
		de: "sparquote-rechner",
		it: "tasso-risparmio",
	},
	toolInvestmentReturn: {
	
		pt: "retorno-investimento",
		en: "investment-return-calculator",
		es: "rendimiento-inversion",
		fr: "rendement-investissement",
		de: "anlagerendite-rechner",
		it: "rendimento-investimento",
	},
	toolInvestorProfile: {
	
		pt: "perfil-investidor",
		en: "investor-profile-quiz",
		es: "perfil-inversor",
		fr: "profil-investisseur",
		de: "anlegerprofil-test",
		it: "profilo-investitore",
	},
	toolDebtToIncome: {
	
		pt: "taxa-de-esforco",
		en: "debt-to-income-calculator",
		es: "ratio-endeudamiento",
		fr: "taux-endettement",
		de: "schuldendienstquote-rechner",
		it: "rapporto-rata-reddito",
	},
	toolEmergencyFund: {
	
		pt: "fundo-de-emergencia",
		en: "emergency-fund-calculator",
		es: "fondo-de-emergencia",
		fr: "epargne-de-precaution",
		de: "notgroschen-rechner",
		it: "fondo-di-emergenza",
	},
	toolMortgage: {
	
		pt: "credito-habitacao",
		en: "mortgage-calculator",
		es: "hipoteca",
		fr: "pret-immobilier",
		de: "hypotheken-rechner",
		it: "mutuo-casa",
	},
	toolEarlyRepayment: {
	
		pt: "simulador-amortizacao-credito",
		en: "early-repayment-calculator",
		es: "amortizacion-anticipada",
		fr: "remboursement-anticipe",
		de: "sondertilgung-rechner",
		it: "estinzione-anticipata",
	},
	toolMortgageTransfer: {
	
		pt: "simulador-transferencia-credito-habitacao",
		en: "mortgage-switch-calculator",
		es: "cambiar-hipoteca-de-banco",
		fr: "rachat-credit-immobilier",
		de: "umschuldung-rechner",
		it: "surroga-mutuo",
	},
	toolHouseholdBudget: {
	
		pt: "orcamento-familiar",
		en: "household-budget-calculator",
		es: "presupuesto-familiar",
		fr: "budget-familial",
		de: "haushaltsbudget-rechner",
		it: "budget-familiare",
	},
	toolSavingsGoal: {
	
		pt: "simulador-poupanca",
		en: "savings-goal-calculator",
		es: "simulador-ahorro",
		fr: "simulateur-epargne",
		de: "sparziel-rechner",
		it: "simulatore-risparmio",
	},
	toolDividendIncome: {
		pt: "rendimento-dividendos",
		en: "dividend-income-calculator",
		es: "calculadora-ingresos-dividendos",
		fr: "calculateur-revenus-dividendes",
		de: "dividendeneinkommen-rechner",
		it: "calcolatore-reddito-dividendi",
	},
	toolTermDeposit: {
	
		pt: "calculadora-depositos-a-prazo",
		en: "term-deposit-calculator",
		es: "calculadora-deposito-a-plazo",
		fr: "calculateur-depot-a-terme",
		de: "festgeld-rechner",
		it: "calcolatore-conto-deposito",
	},
	toolBuyVsRent: {
	
		pt: "comprar-ou-arrendar-casa",
		en: "rent-vs-buy-calculator",
		es: "comprar-o-alquilar-vivienda",
		fr: "acheter-ou-louer",
		de: "kaufen-oder-mieten-rechner",
		it: "comprare-o-affittare-casa",
	},
	toolBorrowingCapacity: {
	
		pt: "quanto-posso-pedir-emprestado",
		en: "how-much-can-i-borrow",
		es: "cuanto-puedo-pedir-prestado",
		fr: "combien-puis-je-emprunter",
		de: "wie-viel-kredit-bekomme-ich",
		it: "quanto-mutuo-posso-chiedere",
	},
	toolRateRevision: {
	
		pt: "simulador-revisao-taxa-credito",
		en: "variable-rate-payment-calculator",
		es: "simulador-revision-tipo-interes",
		fr: "simulateur-revision-taux-variable",
		de: "zinsanpassung-rechner",
		it: "simulatore-rata-mutuo-variabile",
	},
	toolElectricVsFuel: {
		pt: "carro-eletrico-ou-combustivel",
		en: "electric-vs-fuel-car-costs",
		es: "coche-electrico-o-combustible",
		fr: "voiture-electrique-ou-thermique",
		de: "elektroauto-oder-verbrenner-kosten",
		it: "auto-elettrica-o-carburante",
	},
	toolCarLoan: {
	
		pt: "simulador-credito-automovel",
		en: "car-loan-calculator",
		es: "simulador-prestamo-coche",
		fr: "simulateur-credit-auto",
		de: "autokredit-rechner",
		it: "simulatore-prestito-auto",
	},
	toolTreasuryBonds: {
		pt: "simulador-obrigacoes-tesouro",
		en: "treasury-bond-yield-calculator",
		es: "calculadora-bonos-tesoro-portugal",
		fr: "calculateur-obligations-tresor-portugal",
		de: "staatsanleihen-portugal-rechner",
		it: "calcolatore-titoli-stato-portogallo",
	},
	toolSavingsCertificates: {
	
		pt: "simulador-certificados-de-aforro",
		en: "savings-certificates-calculator",
		es: "simulador-certificados-de-ahorro-portugal",
		fr: "simulateur-certificats-epargne-portugal",
		de: "sparzertifikate-portugal-rechner",
		it: "simulatore-certificati-risparmio-portogallo",
	},
	toolPersonalLoan: {
	
		pt: "simulador-credito-pessoal",
		en: "personal-loan-calculator",
		es: "simulador-prestamo-personal",
		fr: "simulateur-pret-personnel",
		de: "privatkredit-rechner",
		it: "calcolo-prestito-personale",
	},
	toolInflation: {
	
		pt: "calculadora-inflacao-portugal",
		en: "portugal-inflation-calculator",
		es: "calculadora-inflacion-portugal",
		fr: "calculateur-inflation-portugal",
		de: "inflationsrechner-portugal",
		it: "calcolo-inflazione-portogallo",
	},
	toolPropertyTax: {
	
		pt: "simulador-imi",
		en: "imi-property-tax-calculator",
		es: "calculadora-imi-portugal",
		fr: "calculateur-imi-portugal",
		de: "imi-rechner-portugal",
		it: "calcolatore-imi-portogallo",
	},
	toolVehicleTax: {
	
		pt: "simulador-iuc",
		en: "portugal-vehicle-tax-iuc-calculator",
		es: "calculadora-iuc-portugal",
		fr: "calculateur-iuc-portugal",
		de: "kfz-steuer-iuc-rechner-portugal",
		it: "calcolatore-iuc-portogallo",
	},
	toolIsv: {
		pt: "simulador-isv",
		en: "portugal-car-import-tax-isv-calculator",
		es: "calculadora-isv-portugal",
		fr: "calculateur-isv-portugal",
		de: "isv-zulassungssteuer-rechner-portugal",
		it: "calcolatore-isv-portogallo",
	},
	toolPropertyCapitalGains: {
	
		pt: "simulador-mais-valias-venda-casa",
		en: "portugal-property-capital-gains-calculator",
		es: "calculadora-plusvalias-venta-vivienda-portugal",
		fr: "calculateur-plus-values-immobilieres-portugal",
		de: "immobilien-veraeusserungsgewinn-rechner-portugal",
		it: "calcolatore-plusvalenze-immobiliari-portogallo",
	},
	toolPurchaseTaxes: {
	
		pt: "simulador-imt-imposto-selo",
		en: "property-purchase-taxes-calculator",
		es: "calculadora-impuestos-compra-vivienda-portugal",
		fr: "simulateur-taxes-achat-immobilier-portugal",
		de: "immobilienkaufsteuern-portugal-rechner",
		it: "calcolo-imposte-acquisto-casa-portogallo",
	},
	toolYouthMortgage: {
	
		pt: "simulador-credito-habitacao-jovem",
		en: "youth-mortgage-calculator-portugal",
		es: "calculadora-hipoteca-joven-portugal",
		fr: "simulateur-credit-immobilier-jeune-portugal",
		de: "jugend-immobilienkredit-portugal-rechner",
		it: "calcolo-mutuo-giovani-portogallo",
	},
	toolNetSalary: {
	
		pt: "simulador-salario-liquido",
		en: "portugal-net-salary-calculator",
		es: "calculadora-salario-neto-portugal",
		fr: "calculateur-salaire-net-portugal",
		de: "nettogehalt-rechner-portugal",
		it: "calcolatore-stipendio-netto-portogallo",
	},
	toolChristmasAllowance: {
	
		pt: "simulador-subsidio-de-natal",
		en: "portugal-christmas-allowance-calculator",
		es: "calculadora-paga-extra-navidad-portugal",
		fr: "calculateur-prime-noel-portugal",
		de: "weihnachtsgeld-rechner-portugal",
		it: "calcolatore-tredicesima-portogallo",
	},
	toolHolidayAllowance: {
	
		pt: "simulador-subsidio-de-ferias",
		en: "portugal-holiday-allowance-calculator",
		es: "calculadora-paga-vacaciones-portugal",
		fr: "calculateur-prime-vacances-portugal",
		de: "urlaubsgeld-rechner-portugal",
		it: "calcolatore-quattordicesima-portogallo",
	},
	toolWithholdingTables: {
	
		pt: "tabelas-retencao-irs-2026",
		en: "portugal-irs-withholding-tables",
		es: "tablas-retencion-irs-portugal",
		fr: "baremes-retenue-source-irs-portugal",
		de: "irs-quellensteuer-tabellen-portugal",
		it: "tabelle-ritenuta-irs-portogallo",
	},
	toolIrsAnnual: {
	
		pt: "simulador-irs-anual",
		en: "portugal-annual-irs-calculator",
		es: "simulador-irs-anual-portugal",
		fr: "simulateur-irs-annuel-portugal",
		de: "irs-jahresausgleich-portugal",
		it: "simulatore-irs-annuale-portogallo",
	},
	toolUnemploymentBenefit: {
	
		pt: "simulador-subsidio-desemprego",
		en: "portugal-unemployment-benefit-calculator",
		es: "calculadora-subsidio-desempleo-portugal",
		fr: "calculateur-allocation-chomage-portugal",
		de: "arbeitslosengeld-rechner-portugal",
		it: "calcolatore-sussidio-disoccupazione-portogallo",
	},
	toolSickPay: {
	
		pt: "simulador-subsidio-doenca",
		en: "portugal-sick-pay-calculator",
		es: "calculadora-baja-medica-portugal",
		fr: "calculateur-indemnites-maladie-portugal",
		de: "krankengeld-rechner-portugal",
		it: "calcolatore-indennita-malattia-portogallo",
	},
	toolDismissalCompensation: {
	
		pt: "simulador-compensacao-despedimento",
		en: "portugal-dismissal-compensation-calculator",
		es: "calculadora-indemnizacion-despido-portugal",
		fr: "calculateur-indemnite-licenciement-portugal",
		de: "abfindungsrechner-kuendigung-portugal",
		it: "calcolatore-indennita-licenziamento-portogallo",
	},
	toolSp500History: {
	
		pt: "rentabilidade-sp500-historica",
		en: "sp500-historical-returns-calculator",
		es: "rentabilidad-historica-sp500",
		fr: "rendement-historique-sp500",
		de: "sp500-historische-rendite-rechner",
		it: "rendimento-storico-sp500",
	},
	toolEuribor: {
	
		pt: "euribor-hoje",
		en: "euribor-today-rates",
		es: "euribor-hoy",
		fr: "euribor-aujourdhui",
		de: "euribor-aktuell",
		it: "euribor-oggi",
	},
	toolDepositRateIndex: {
	
		pt: "indice-taxas-depositos-a-prazo",
		en: "term-deposit-rate-index-portugal",
		es: "indice-tipos-depositos-plazo-portugal",
		fr: "indice-taux-depots-a-terme-portugal",
		de: "festgeldzins-index-portugal",
		it: "indice-tassi-depositi-vincolati-portogallo",
	},
	toolTermDepositOffers: {
	
		pt: "comparador-depositos-a-prazo",
		en: "term-deposit-comparison-portugal",
		es: "comparador-depositos-plazo-portugal",
		fr: "comparateur-depots-a-terme-portugal",
		de: "festgeld-vergleich-portugal",
		it: "confronto-depositi-vincolati-portogallo",
	},
	toolElectricityIndex: {
	
		pt: "indice-da-eletricidade",
		en: "electricity-price-index-portugal",
		es: "indice-precio-electricidad-portugal",
		fr: "indice-prix-electricite-portugal",
		de: "strompreisindex-portugal",
		it: "indice-prezzo-elettricita-portogallo",
	},
	toolElectricityTariffComparison: {
	
		pt: "comparador-tarifarios-eletricidade",
		en: "electricity-tariff-comparison",
		es: "comparador-tarifas-electricidad-portugal",
		fr: "comparateur-tarifs-electricite-portugal",
		de: "stromtarifvergleich-portugal",
		it: "confronto-tariffe-elettricita-portogallo",
	},
	toolFuelPrices: {
	
		pt: "preco-dos-combustiveis",
		en: "fuel-prices-portugal",
		es: "precio-combustibles-portugal",
		fr: "prix-carburants-portugal",
		de: "kraftstoffpreise-portugal",
		it: "prezzi-carburanti-portogallo",
	},
	toolApplianceCost: {
		pt: "calculadora-consumo-eletrodomesticos",
		en: "appliance-running-cost-calculator",
		es: "calculadora-consumo-electrodomesticos",
		fr: "calculateur-cout-electromenager",
		de: "stromkostenrechner-haushaltsgeraete",
		it: "calcolatore-consumo-elettrodomestici",
	},
	toolTripCost: {
		pt: "calculadora-custo-viagem-carro",
		en: "car-trip-cost-calculator-portugal",
		es: "calculadora-coste-viaje-coche-portugal",
		fr: "calculateur-cout-trajet-voiture-portugal",
		de: "fahrtkostenrechner-auto-portugal",
		it: "calcolatore-costo-viaggio-auto-portogallo",
	},
	toolGoldPrice: {
	
		pt: "preco-do-ouro",
		en: "gold-price-per-gram",
		es: "precio-del-oro-gramo",
		fr: "prix-or-gramme",
		de: "goldpreis-pro-gramm",
		it: "prezzo-oro-grammo",
	},
	toolFreeBankAccounts: {
	
		pt: "contas-bancarias-gratuitas",
		en: "free-bank-accounts-portugal",
		es: "cuentas-bancarias-gratuitas-portugal",
		fr: "comptes-bancaires-gratuits-portugal",
		de: "kostenlose-bankkonten-portugal",
		it: "conti-bancari-gratuiti-portogallo",
	},
	toolRemuneratedAccounts: {
	
		pt: "contas-remuneradas",
		en: "savings-accounts-portugal-comparison",
		es: "cuentas-remuneradas-portugal",
		fr: "comptes-remuneres-portugal",
		de: "verzinste-konten-portugal",
		it: "conti-remunerati-portogallo",
	},
	toolFinancialInsurance: {
		pt: "seguros-financeiros",
		en: "savings-insurance-portugal-comparison",
		es: "seguros-de-ahorro-portugal",
		fr: "assurances-epargne-portugal",
		de: "kapitalversicherungen-portugal",
		it: "assicurazioni-risparmio-portogallo",
	},
	toolBrokerFees: {
	
		pt: "comparador-de-corretoras",
		en: "broker-fees-comparison-portugal",
		es: "comparador-brokers-portugal",
		fr: "comparateur-courtiers-portugal",
		de: "broker-vergleich-portugal",
		it: "confronto-broker-portogallo",
	},
	toolPprComparison: {
	
		pt: "comparador-ppr",
		en: "ppr-comparison-portugal",
		es: "comparador-ppr-portugal",
		fr: "comparateur-ppr-portugal",
		de: "ppr-vergleich-portugal",
		it: "confronto-ppr-portogallo",
	},
	toolRentUpdate: {
	
		pt: "simulador-atualizacao-rendas",
		en: "portugal-rent-update-calculator",
		es: "calculadora-actualizacion-rentas-portugal",
		fr: "calculateur-revalorisation-loyer-portugal",
		de: "mietanpassung-rechner-portugal",
		it: "calcolatore-aggiornamento-affitto-portogallo",
	},
	toolStatePension: {
	
		pt: "simulador-pensao-reforma",
		en: "portugal-state-pension-calculator",
		es: "calculadora-pension-jubilacion-portugal",
		fr: "calculateur-pension-retraite-portugal",
		de: "rentenrechner-portugal",
		it: "calcolatore-pensione-vecchiaia-portogallo",
	},
	toolRetirementDate: {
		pt: "calculadora-idade-reforma",
		en: "portugal-retirement-age-calculator",
		es: "calculadora-edad-jubilacion-portugal",
		fr: "calculateur-age-retraite-portugal",
		de: "renteneintrittsalter-portugal-rechner",
		it: "calcolatore-eta-pensionabile-portogallo",
	},
	toolVatExemption: {
		pt: "simulador-isencao-iva-artigo-53",
		en: "portugal-vat-exemption-article-53-checker",
		es: "simulador-exencion-iva-articulo-53-portugal",
		fr: "simulateur-franchise-tva-article-53-portugal",
		de: "mehrwertsteuerbefreiung-artikel-53-portugal",
		it: "verifica-esenzione-iva-articolo-53-portogallo",
	},
	toolCategoryBRegime: {
		pt: "regime-simplificado-ou-contabilidade-organizada",
		en: "simplified-regime-vs-organised-accounting-portugal",
		es: "regimen-simplificado-o-contabilidad-organizada-portugal",
		fr: "regime-simplifie-ou-comptabilite-organisee-portugal",
		de: "vereinfachte-regelung-oder-buchfuehrung-portugal",
		it: "regime-semplificato-o-contabilita-organizzata-portogallo",
	},
	toolCryptoTax: {
		pt: "simulador-imposto-criptoativos",
		en: "portugal-crypto-capital-gains-calculator",
		es: "calculadora-impuestos-criptoactivos-portugal",
		fr: "calculateur-impot-cryptoactifs-portugal",
		de: "krypto-gewinnsteuer-rechner-portugal",
		it: "calcolatore-imposte-crypto-portogallo",
	},
	toolInvestmentTax: {
	
		pt: "simulador-imposto-mais-valias-acoes-etfs",
		en: "portugal-shares-etf-capital-gains-calculator",
		es: "calculadora-plusvalias-acciones-etf-portugal",
		fr: "calculateur-plus-values-actions-etf-portugal",
		de: "aktien-etf-veraeusserungsgewinn-rechner-portugal",
		it: "calcolatore-plusvalenze-azioni-etf-portogallo",
	},
	pagePersonalFinanceApp: {
	
		pt: "app-de-financas-pessoais",
		en: "personal-finance-app",
		es: "aplicacion-finanzas-personales",
		fr: "application-finances-personnelles",
		de: "app-fuer-persoenliche-finanzen",
		it: "app-per-finanze-personali",
	},
	pageOpenBankingApp: {
	
		pt: "app-open-banking",
		en: "open-banking-app",
		es: "app-open-banking",
		fr: "application-open-banking",
		de: "open-banking-app",
		it: "app-open-banking",
	},
	pageBudgetApp: {
	
		pt: "app-de-orcamento",
		en: "budget-app",
		es: "app-de-presupuesto",
		fr: "application-de-budget",
		de: "budget-app",
		it: "app-di-budget",
	},
	adNetWorth: {
	
		pt: "quanto-vales",
		en: "know-your-worth",
		es: "cuanto-vales",
		fr: "combien-vaux-tu",
		de: "was-bist-du-wert",
		it: "quanto-vali",
	},
	adFragmentation: {
	
		pt: "tudo-num-so-lugar",
		en: "one-place",
		es: "todo-en-un-lugar",
		fr: "tout-au-meme-endroit",
		de: "alles-an-einem-ort",
		it: "tutto-in-un-posto",
	},
	adOpenBanking: {
	
		pt: "open-banking",
		en: "open-banking",
		es: "open-banking",
		fr: "open-banking",
		de: "open-banking",
		it: "open-banking",
	},
	pageBestBudgetingApps: {
		pt: "melhores-apps-orcamento-europa",
		en: "best-budgeting-apps-europe",
		es: "mejores-apps-presupuesto-europa",
		fr: "meilleures-applis-budget-europe",
		de: "beste-budget-apps-europa",
		it: "migliori-app-budget-europa",
	},
	pageSelfHostedApps: {
		pt: "apps-financas-alojamento-proprio",
		en: "self-hosted-personal-finance-apps",
		es: "apps-finanzas-personales-autoalojadas",
		fr: "applis-finances-personnelles-auto-hebergees",
		de: "selbst-gehostete-finanz-apps",
		it: "app-finanza-personale-self-hosted",
	},
	pageBestAppsPortugal: {
		pt: "melhores-apps-orcamento-portugal",
		en: "best-budgeting-apps-portugal",
		es: "mejores-apps-presupuesto-portugal",
		fr: "meilleures-applis-budget-portugal",
		de: "beste-budget-apps-portugal",
		it: "migliori-app-budget-portugal",
	},
	pageBestAppsSpain: {
		pt: "melhores-apps-orcamento-espanha",
		en: "best-budgeting-apps-spain",
		es: "mejores-apps-presupuesto-espana",
		fr: "meilleures-applis-budget-espagne",
		de: "beste-budget-apps-spanien",
		it: "migliori-app-budget-spagna",
	},
	pageBestAppsItaly: {
		pt: "melhores-apps-orcamento-italia",
		en: "best-budgeting-apps-italy",
		es: "mejores-apps-presupuesto-italia",
		fr: "meilleures-applis-budget-italie",
		de: "beste-budget-apps-italien",
		it: "migliori-app-budget-italia",
	},
	pageBestAppsFrance: {
		pt: "melhores-apps-orcamento-franca",
		en: "best-budgeting-apps-france",
		es: "mejores-apps-presupuesto-francia",
		fr: "meilleures-applis-budget-france",
		de: "beste-budget-apps-frankreich",
		it: "migliori-app-budget-francia",
	},
	pageBestAppsGermany: {
		pt: "melhores-apps-orcamento-alemanha",
		en: "best-budgeting-apps-germany",
		es: "mejores-apps-presupuesto-alemania",
		fr: "meilleures-applis-budget-allemagne",
		de: "beste-budget-apps-deutschland",
		it: "migliori-app-budget-germania",
	},
	pageSpreadsheetGuide: {
		pt: "da-folha-de-calculo-para-uma-app",
		en: "from-spreadsheet-to-app",
		es: "de-la-hoja-de-calculo-a-una-app",
		fr: "du-tableur-a-une-application",
		de: "von-der-tabelle-zur-app",
		it: "dal-foglio-di-calcolo-a-un-app",
	},
	pageYnabAlternatives: {
		pt: "alternativas-gratis-ynab-europa",
		en: "free-ynab-alternatives-europe",
		es: "alternativas-gratis-ynab-europa",
		fr: "alternatives-gratuites-ynab-europe",
		de: "kostenlose-ynab-alternativen-europa",
		it: "alternative-gratuite-ynab-europa",
	},
	compareActualBudget: {
	
		pt: "wondermoney-vs-actual-budget",
		en: "wondermoney-vs-actual-budget",
		es: "wondermoney-vs-actual-budget",
		fr: "wondermoney-vs-actual-budget",
		de: "wondermoney-vs-actual-budget",
		it: "wondermoney-vs-actual-budget",
	},
	compareFireflyIii: {
	
		pt: "wondermoney-vs-firefly-iii",
		en: "wondermoney-vs-firefly-iii",
		es: "wondermoney-vs-firefly-iii",
		fr: "wondermoney-vs-firefly-iii",
		de: "wondermoney-vs-firefly-iii",
		it: "wondermoney-vs-firefly-iii",
	},
	compareMonarch: {
	
		pt: "wondermoney-vs-monarch-money",
		en: "wondermoney-vs-monarch-money",
		es: "wondermoney-vs-monarch-money",
		fr: "wondermoney-vs-monarch-money",
		de: "wondermoney-vs-monarch-money",
		it: "wondermoney-vs-monarch-money",
	},
	compareWalletBudgetbakers: {
	
		pt: "wondermoney-vs-wallet-by-budgetbakers",
		en: "wondermoney-vs-wallet-by-budgetbakers",
		es: "wondermoney-vs-wallet-by-budgetbakers",
		fr: "wondermoney-vs-wallet-by-budgetbakers",
		de: "wondermoney-vs-wallet-by-budgetbakers",
		it: "wondermoney-vs-wallet-by-budgetbakers",
	},
	compareYnab: {
	
		pt: "wondermoney-vs-ynab",
		en: "wondermoney-vs-ynab",
		es: "wondermoney-vs-ynab",
		fr: "wondermoney-vs-ynab",
		de: "wondermoney-vs-ynab",
		it: "wondermoney-vs-ynab",
	},
	compareFinary: {
	
		pt: "wondermoney-vs-finary",
		en: "wondermoney-vs-finary",
		es: "wondermoney-vs-finary",
		fr: "wondermoney-vs-finary",
		de: "wondermoney-vs-finary",
		it: "wondermoney-vs-finary",
	},
	compareSure: {
	
		pt: "wondermoney-vs-sure",
		en: "wondermoney-vs-sure",
		es: "wondermoney-vs-sure",
		fr: "wondermoney-vs-sure",
		de: "wondermoney-vs-sure",
		it: "wondermoney-vs-sure",
	},
	compareLunchMoney: {
	
		pt: "wondermoney-vs-lunch-money",
		en: "wondermoney-vs-lunch-money",
		es: "wondermoney-vs-lunch-money",
		fr: "wondermoney-vs-lunch-money",
		de: "wondermoney-vs-lunch-money",
		it: "wondermoney-vs-lunch-money",
	},
	compareGhostfolio: {
		pt: "wondermoney-vs-ghostfolio",
		en: "wondermoney-vs-ghostfolio",
		es: "wondermoney-vs-ghostfolio",
		fr: "wondermoney-vs-ghostfolio",
		de: "wondermoney-vs-ghostfolio",
		it: "wondermoney-vs-ghostfolio",
	},
	compareGnucash: {
		pt: "wondermoney-vs-gnucash",
		en: "wondermoney-vs-gnucash",
		es: "wondermoney-vs-gnucash",
		fr: "wondermoney-vs-gnucash",
		de: "wondermoney-vs-gnucash",
		it: "wondermoney-vs-gnucash",
	},
	compareToshl: {
		pt: "wondermoney-vs-toshl",
		en: "wondermoney-vs-toshl",
		es: "wondermoney-vs-toshl",
		fr: "wondermoney-vs-toshl",
		de: "wondermoney-vs-toshl",
		it: "wondermoney-vs-toshl",
	},
	compareSpendee: {
		pt: "wondermoney-vs-spendee",
		en: "wondermoney-vs-spendee",
		es: "wondermoney-vs-spendee",
		fr: "wondermoney-vs-spendee",
		de: "wondermoney-vs-spendee",
		it: "wondermoney-vs-spendee",
	},
	compareFinanzguru: {
		pt: "wondermoney-vs-finanzguru",
		en: "wondermoney-vs-finanzguru",
		es: "wondermoney-vs-finanzguru",
		fr: "wondermoney-vs-finanzguru",
		de: "wondermoney-vs-finanzguru",
		it: "wondermoney-vs-finanzguru",
	},
	compareBankin: {
		pt: "wondermoney-vs-bankin",
		en: "wondermoney-vs-bankin",
		es: "wondermoney-vs-bankin",
		fr: "wondermoney-vs-bankin",
		de: "wondermoney-vs-bankin",
		it: "wondermoney-vs-bankin",
	},
	toolChildcare: {
	
		pt: "simulador-custo-creche",
		en: "childcare-cost-calculator",
		es: "calculadora-coste-guarderia-portugal",
		fr: "calculateur-cout-creche-portugal",
		de: "kita-kosten-rechner-portugal",
		it: "calcolatore-costo-asilo-nido-portogallo",
	},
	toolParentalLeave: {
	
		pt: "simulador-licenca-parental",
		en: "portugal-parental-leave-calculator",
		es: "calculadora-permiso-parental-portugal",
		fr: "calculateur-conge-parental-portugal",
		de: "elternzeit-rechner-portugal",
		it: "calcolatore-congedo-parentale-portogallo",
	},
	toolPorta65: {
	
		pt: "simulador-porta-65-jovem",
		en: "portugal-porta-65-jovem-calculator",
		es: "calculadora-porta-65-jovem-portugal",
		fr: "calculateur-porta-65-jovem-portugal",
		de: "porta-65-jovem-rechner-portugal",
		it: "calcolatore-porta-65-jovem-portogallo",
	},
	toolRecibosVerdes: {
		pt: "simulador-seguranca-social-recibos-verdes",
		en: "portugal-recibos-verdes-calculator",
		es: "calculadora-recibos-verdes-portugal",
		fr: "calculateur-recibos-verdes-portugal",
		de: "recibos-verdes-rechner-portugal",
		it: "calcolatore-recibos-verdes-portogallo",
	},
	toolFamilyAllowance: {
	
		pt: "simulador-abono-de-familia",
		en: "portugal-family-allowance-calculator",
		es: "calculadora-abono-de-familia-portugal",
		fr: "calculateur-allocation-familiale-portugal",
		de: "kindergeld-portugal-rechner",
		it: "calcolatore-assegno-familiare-portogallo",
	},
} as const satisfies Record<string, LocalizedSlugByLang>

export type RouteId = keyof typeof ROUTE_SLUGS

export const TOP_LEVEL_PAGE_ROUTE_IDS = [
	"pageAbout",
	"pageSupportUs",
	"pageGuidedStart",
	"pageEtfTracker",
	"pagePortfolioTracker",
	"pageNetWorthTracker",
	"pageFireCalculator",
	"pageHowToCalculateNetWorth",
	"pagePersonalFinanceApp",
	"pageOpenBankingApp",
	"pageBudgetApp",
] as const satisfies ReadonlyArray<RouteId>

// Top-level pages with their own route file in each locale tree, named by the
// localized slug (`src/pages/{lang}/{slug}.astro`). They used to be served under
// the Portuguese slug in every locale too; vercel.json now 301s those addresses
// to the localized slug.
export const STANDALONE_PAGE_ROUTE_IDS = [
	"alternativaExcel",
	"appFinancasPortugal",
	"controloGastos",
	"gestaoFinanceira",
] as const satisfies ReadonlyArray<RouteId>

export type StandalonePageRouteId = (typeof STANDALONE_PAGE_ROUTE_IDS)[number]

// Other top-level pages with their own route file in each locale tree, such as
// the lead-magnet guide. Listed so the language switcher maps their slugs too.
const OTHER_TOP_LEVEL_ROUTE_IDS = [
	"pageResources",
	"pageSavingsGuide",
	"guideMoneyCheckin",
	"pageBestBudgetingApps",
	"pageSelfHostedApps",
	"pageBestAppsPortugal",
	"pageBestAppsSpain",
	"pageBestAppsItaly",
	"pageBestAppsFrance",
	"pageBestAppsGermany",
	"pageYnabAlternatives",
	"pageSpreadsheetGuide",
] as const satisfies ReadonlyArray<RouteId>

// Curated lists of outside resources (podcasts, newsletters, books, events…), each a page under the
// resources hub: `/{lang}/{pageResources slug}/{slug}`. One dynamic route file per
// locale tree serves them all (`src/pages/{lang}/{resources}/[list].astro`).
export const CURATED_LIST_ROUTE_IDS = [
	"resourcePodcasts",
	"resourceNewsletters",
	"resourceYoutube",
	"resourceBooks",
	"resourceCourses",
	"resourceForums",
	"resourceEvents",
] as const satisfies ReadonlyArray<RouteId>

export type CuratedListRouteId = (typeof CURATED_LIST_ROUTE_IDS)[number]

export const FEATURE_ROUTE_IDS = [
	"featureAccounts",
	"featureBudgeting",
	"featureCategorization",
	"featureCredits",
	"featureFinancialMarkets",
	"featureGoals",
	"featureNetWorth",
	"featurePrivacy",
	"featurePortfolio",
	"featureReports",
	"featureHousehold",
	"featureImports",
	"featureRecurring",
	"featureAssistant",
	"featureMultiCurrency",
	"featureSelfHosting",
] as const satisfies ReadonlyArray<RouteId>

export const TOOL_ROUTE_IDS = [
	"toolCompoundInterest",
	"toolNetWorth",
	"toolSavingsRate",
	"toolInvestmentReturn",
	"toolInvestorProfile",
	"toolDebtToIncome",
	"toolEmergencyFund",
	"toolMortgage",
	"toolHouseholdBudget",
	"toolSavingsGoal",
	"toolDividendIncome",
	"toolTermDeposit",
	"toolEarlyRepayment",
	"toolBuyVsRent",
	"toolBorrowingCapacity",
	"toolMortgageTransfer",
	"toolRateRevision",
	"toolCarLoan",
	"toolElectricVsFuel",
	"toolPersonalLoan",
	"toolInflation",
	"toolSavingsCertificates",
	"toolTreasuryBonds",
	"toolPropertyTax",
	"toolPurchaseTaxes",
	"toolYouthMortgage",
	"toolNetSalary",
	"toolChristmasAllowance",
	"toolHolidayAllowance",
	"toolWithholdingTables",
	"toolIrsAnnual",
	"toolUnemploymentBenefit",
	"toolSickPay",
	"toolDismissalCompensation",
	"toolVehicleTax",
	"toolIsv",
	"toolPropertyCapitalGains",
	"toolStatePension",
	"toolRetirementDate",
	"toolSp500History",
	"toolEuribor",
	"toolDepositRateIndex",
	"toolTermDepositOffers",
	"toolElectricityIndex",
	"toolElectricityTariffComparison",
	"toolFuelPrices",
	"toolTripCost",
	"toolApplianceCost",
	"toolGoldPrice",
	"toolFreeBankAccounts",
	"toolRemuneratedAccounts",
	"toolFinancialInsurance",
	"toolBrokerFees",
	"toolPprComparison",
	"toolRentUpdate",
	"toolInvestmentTax",
	"toolCryptoTax",
	"toolVatExemption",
	"toolCategoryBRegime",
	"toolChildcare",
	"toolParentalLeave",
	"toolPorta65",
	"toolFamilyAllowance",
	"toolRecibosVerdes",
] as const satisfies ReadonlyArray<RouteId>

export type ToolRouteId = (typeof TOOL_ROUTE_IDS)[number]

// Paid-traffic ad landing pages (message-matched to Meta ad angles). Kept in a
// distinct `/go/` namespace and always rendered noindex,follow so they never
// compete with the equivalent SEO pages for organic rankings.
export const AD_LANDING_ROUTE_IDS = [
	"adNetWorth",
	"adFragmentation",
	"adOpenBanking",
] as const satisfies ReadonlyArray<RouteId>

export type AdLandingRouteId = (typeof AD_LANDING_ROUTE_IDS)[number]

// "WonderMoney vs <competitor>" pages under `/{lang}/compare/`, one dynamic route file per
// locale tree (`src/pages/{lang}/compare/[comparison].astro`); each one's table and sources are
// in src/lib/comparisons.ts.
export const COMPARISON_ROUTE_IDS = [
	"compareActualBudget",
	"compareFireflyIii",
	"compareMonarch",
	"compareWalletBudgetbakers",
	"compareYnab",
	"compareFinary",
	"compareSure",
	"compareLunchMoney",
	"compareGhostfolio",
	"compareGnucash",
	"compareToshl",
	"compareSpendee",
	"compareFinanzguru",
	"compareBankin",
] as const satisfies ReadonlyArray<RouteId>

export type ComparisonRouteId = (typeof COMPARISON_ROUTE_IDS)[number]

const FEATURE_ROUTE_ID_SET = new Set<RouteId>(FEATURE_ROUTE_IDS)
const TOOL_ROUTE_ID_SET = new Set<RouteId>(TOOL_ROUTE_IDS)
const AD_LANDING_ROUTE_ID_SET = new Set<RouteId>(AD_LANDING_ROUTE_IDS)
const CURATED_LIST_ROUTE_ID_SET = new Set<RouteId>(CURATED_LIST_ROUTE_IDS)
const COMPARISON_ROUTE_ID_SET = new Set<RouteId>(COMPARISON_ROUTE_IDS)

export { SUPPORTED_LANGS, toLang }
export type { Lang }

export function getLocalizedSlug(routeId: RouteId, lang: Lang): string {
	const route = ROUTE_SLUGS[routeId]

	if (!route) {
		throw new Error(`Unknown route id: ${String(routeId)}`)
	}

	return route[lang]
}

export function toLocalizedPath(routeId: RouteId, lang: Lang): string {
	const slug = getLocalizedSlug(routeId, lang)

	if (FEATURE_ROUTE_ID_SET.has(routeId)) {
		return `/${lang}/features/${slug}`
	}

	if (TOOL_ROUTE_ID_SET.has(routeId)) {
		return `/${lang}/tools/${slug}`
	}

	if (AD_LANDING_ROUTE_ID_SET.has(routeId)) {
		return `/${lang}/go/${slug}`
	}

	if (COMPARISON_ROUTE_ID_SET.has(routeId)) {
		return `/${lang}/compare/${slug}`
	}

	if (CURATED_LIST_ROUTE_ID_SET.has(routeId)) {
		return `/${lang}/${getLocalizedSlug("pageResources", lang)}/${slug}`
	}

	return `/${lang}/${slug}`
}

/** Pages with no `RouteId` of their own, by the first segment after the locale (none: the home page). */
const SECTION_PAGE_IDS = {
	"": "pageHome",
	tools: "pageToolsHub",
	learn: "pageLearn",
	glossary: "pageGlossary",
} as const

export type PageId = RouteId | (typeof SECTION_PAGE_IDS)[keyof typeof SECTION_PAGE_IDS]

/** Every id `pageIdForPathname` can give, and so every id a store link can carry. */
export const PAGE_IDS: ReadonlyArray<PageId> = [
	...(Object.keys(ROUTE_SLUGS) as RouteId[]),
	...Object.values(SECTION_PAGE_IDS),
]

let pageIdByPath: Map<string, PageId> | undefined

/**
 * The id of the page at `pathname`, the same in every locale: its route id, or its section's for
 * the home page, the tools hub and every learn and glossary page. Undefined for anything else
 * (the 404 page). `Layout.astro` puts it on the `<body>` for the store links (`storeLinks.ts`).
 */
export function pageIdForPathname(pathname: string): PageId | undefined {
	const { lang, segments, hasPrefix } = parsePathname(pathname)
	if (!hasPrefix) return undefined
	pageIdByPath ??= new Map(
		(Object.keys(ROUTE_SLUGS) as RouteId[]).flatMap((routeId) =>
			SUPPORTED_LANGS.map((locale) => [toLocalizedPath(routeId, locale), routeId] as const),
		),
	)
	const routeId = pageIdByPath.get(`/${[lang, ...segments].join("/")}`)
	if (routeId) return routeId

	const [section = "", ...rest] = segments
	if (section === "tools" && rest.length > 0) return undefined
	return Object.hasOwn(SECTION_PAGE_IDS, section)
		? SECTION_PAGE_IDS[section as keyof typeof SECTION_PAGE_IDS]
		: undefined
}

export function toToolsHubPath(lang: Lang): string {
	return `/${lang}/tools`
}

const SITE_URL = "https://wonder.money"
/** The version search engines show people whose language the site does not have. */
const X_DEFAULT_LANG: Lang = "en"

export function buildAlternateLinksForPath(
	pathByLang: (lang: Lang) => string,
): Array<{ hrefLang: string; href: string }> {
	const links = SUPPORTED_LANGS.map((lang) => ({
		hrefLang: lang,
		href: `${SITE_URL}${pathByLang(lang)}`,
	}))

	return [
		...links,
		{ hrefLang: "x-default", href: `${SITE_URL}${pathByLang(X_DEFAULT_LANG)}` },
	]
}

export function buildAlternateLinks(
	routeId: RouteId,
): Array<{ hrefLang: string; href: string }> {
	return buildAlternateLinksForPath((lang) => toLocalizedPath(routeId, lang))
}

function parsePathname(pathname: string): {
	lang: Lang
	segments: string[]
	hasPrefix: boolean
} {
	const normalized = pathname.split(/[?#]/)[0] || "/"
	const segments = normalized.split("/").filter(Boolean)
	const firstSegment = segments[0]
	const hasPrefix = SUPPORTED_LANGS.includes(firstSegment as Lang)
	const lang = hasPrefix ? (firstSegment as Lang) : "pt"

	return {
		lang,
		segments: hasPrefix ? segments.slice(1) : segments,
		hasPrefix,
	}
}

export function toLocalizedPathname(pathname: string, nextLang: Lang): string {
	const { lang: currentLang, segments } = parsePathname(pathname)

	if (segments.length === 0) {
		return `/${nextLang}`
	}

	const [first, second, ...rest] = segments

	if (first === "features" && second) {
		try {
			const routeId = resolveFeatureRouteId(currentLang, second)
			const localizedSlug = getLocalizedSlug(routeId, nextLang)
			const suffix = rest.length > 0 ? `/${rest.join("/")}` : ""
			return `/${nextLang}/features/${localizedSlug}${suffix}`
		} catch {
			return `/${nextLang}/features/${second}${rest.length > 0 ? `/${rest.join("/")}` : ""}`
		}
	}

	if (first === "tools" && second) {
		try {
			const routeId = resolveToolRouteId(currentLang, second)
			const localizedSlug = getLocalizedSlug(routeId, nextLang)
			const suffix = rest.length > 0 ? `/${rest.join("/")}` : ""
			return `/${nextLang}/tools/${localizedSlug}${suffix}`
		} catch {
			return `/${nextLang}/tools/${second}${rest.length > 0 ? `/${rest.join("/")}` : ""}`
		}
	}

	if (first === "go" && second) {
		try {
			const routeId = resolveAdLandingRouteId(currentLang, second)
			const localizedSlug = getLocalizedSlug(routeId, nextLang)
			const suffix = rest.length > 0 ? `/${rest.join("/")}` : ""
			return `/${nextLang}/go/${localizedSlug}${suffix}`
		} catch {
			return `/${nextLang}/go/${second}${rest.length > 0 ? `/${rest.join("/")}` : ""}`
		}
	}

	if (first === "compare" && second) {
		try {
			const routeId = resolveRouteIdFor(COMPARISON_ROUTE_IDS, currentLang, second)
			const suffix = rest.length > 0 ? `/${rest.join("/")}` : ""
			return `${toLocalizedPath(routeId, nextLang)}${suffix}`
		} catch {
			return `/${nextLang}/${segments.join("/")}`
		}
	}

	if (second && first === getLocalizedSlug("pageResources", currentLang)) {
		try {
			const routeId = resolveRouteIdFor(CURATED_LIST_ROUTE_IDS, currentLang, second)
			const suffix = rest.length > 0 ? `/${rest.join("/")}` : ""
			return `${toLocalizedPath(routeId, nextLang)}${suffix}`
		} catch {
			// Not a curated list: handled as a top-level page below.
		}
	}

	if (first === "learn" && second === "banks" && rest.length === 1) {
		const country = BANK_COUNTRIES.find((code) => BANK_COUNTRY_SLUGS[code][currentLang] === rest[0])
		if (country) return bankDirectoryPath(country, nextLang)
	}

	if (first === "learn" || first === "glossary") {
		return `/${nextLang}/${segments.join("/")}`
	}

	const [slug, ...tail] = segments
	try {
		const routeId = resolveRouteIdFor(
			[
				...TOP_LEVEL_PAGE_ROUTE_IDS,
				...STANDALONE_PAGE_ROUTE_IDS,
				...OTHER_TOP_LEVEL_ROUTE_IDS,
			],
			currentLang,
			slug,
		)
		const localizedSlug = getLocalizedSlug(routeId, nextLang)
		const suffix = tail.length > 0 ? `/${tail.join("/")}` : ""
		return `/${nextLang}/${localizedSlug}${suffix}`
	} catch {
		return `/${nextLang}/${segments.join("/")}`
	}
}

function resolveRouteIdFor(
	ids: ReadonlyArray<RouteId>,
	lang: Lang,
	slug: string,
): RouteId {
	const routeId = ids.find((candidate) => getLocalizedSlug(candidate, lang) === slug)

	if (!routeId) {
		throw new Error(`Unknown localized slug for ${lang}: ${slug}`)
	}

	return routeId
}

export function resolveTopLevelPageRouteId(lang: Lang, slug: string): RouteId {
	return resolveRouteIdFor(TOP_LEVEL_PAGE_ROUTE_IDS, lang, slug)
}

export function resolveFeatureRouteId(lang: Lang, slug: string): RouteId {
	return resolveRouteIdFor(FEATURE_ROUTE_IDS, lang, slug)
}

export function resolveToolRouteId(lang: Lang, slug: string): RouteId {
	return resolveRouteIdFor(TOOL_ROUTE_IDS, lang, slug)
}

export function resolveAdLandingRouteId(lang: Lang, slug: string): RouteId {
	return resolveRouteIdFor(AD_LANDING_ROUTE_IDS, lang, slug)
}

const LEGACY_TOOL_ROUTE_ID_BY_KEY: Record<string, ToolRouteId> = {
	"toolcompoundinterest": "toolCompoundInterest",
	"compoundinterestcalculator": "toolCompoundInterest",
	"compound-interest-calculator": "toolCompoundInterest",
	"juros-compostos": "toolCompoundInterest",
	"toolnetworth": "toolNetWorth",
	"networthcalculator": "toolNetWorth",
	"net-worth-calculator": "toolNetWorth",
	"patrimonio-liquido": "toolNetWorth",
	"toolsavingsrate": "toolSavingsRate",
	"savingsratecalculator": "toolSavingsRate",
	"savings-rate-calculator": "toolSavingsRate",
	"taxa-poupanca": "toolSavingsRate",
	"toolinvestmentreturn": "toolInvestmentReturn",
	"investmentreturncalculator": "toolInvestmentReturn",
	"investment-return-calculator": "toolInvestmentReturn",
	"retorno-investimento": "toolInvestmentReturn",
	"toolinvestorprofile": "toolInvestorProfile",
	"investor-profile-quiz": "toolInvestorProfile",
	"investor-profile": "toolInvestorProfile",
	"perfil-investidor": "toolInvestorProfile",
	"tooldebttoincome": "toolDebtToIncome",
	"debttoincomecalculator": "toolDebtToIncome",
	"debt-to-income-calculator": "toolDebtToIncome",
	"taxa-de-esforco": "toolDebtToIncome",
	"toolemergencyfund": "toolEmergencyFund",
	"emergencyfundcalculator": "toolEmergencyFund",
	"emergency-fund-calculator": "toolEmergencyFund",
	"emergency-fund": "toolEmergencyFund",
	"fundo-de-emergencia": "toolEmergencyFund",
	"toolmortgage": "toolMortgage",
	"mortgagecalculator": "toolMortgage",
	"mortgage-calculator": "toolMortgage",
	"loan-calculator": "toolMortgage",
	"credito-habitacao": "toolMortgage",
	"toolhouseholdbudget": "toolHouseholdBudget",
	"householdbudgetcalculator": "toolHouseholdBudget",
	"household-budget-calculator": "toolHouseholdBudget",
	"orcamento-familiar": "toolHouseholdBudget",
	"toolsavingsgoal": "toolSavingsGoal",
	"savingsgoalcalculator": "toolSavingsGoal",
	"savings-goal-calculator": "toolSavingsGoal",
	"savings-goal": "toolSavingsGoal",
	"simulador-poupanca": "toolSavingsGoal",
	"tooltermdeposit": "toolTermDeposit",
	"termdepositcalculator": "toolTermDeposit",
	"term-deposit-calculator": "toolTermDeposit",
	"term-deposit": "toolTermDeposit",
	"calculadora-depositos-a-prazo": "toolTermDeposit",
	"depositos-a-prazo": "toolTermDeposit",
	"deposito-a-prazo": "toolTermDeposit",
	"toolearlyrepayment": "toolEarlyRepayment",
	"earlyrepaymentcalculator": "toolEarlyRepayment",
	"early-repayment-calculator": "toolEarlyRepayment",
	"simulador-amortizacao-credito": "toolEarlyRepayment",
	"toolbuyvsrent": "toolBuyVsRent",
	"buy-vs-rent": "toolBuyVsRent",
	"rent-vs-buy-calculator": "toolBuyVsRent",
	"comprar-ou-arrendar-casa": "toolBuyVsRent",
	"toolborrowingcapacity": "toolBorrowingCapacity",
	"borrowingcapacitycalculator": "toolBorrowingCapacity",
	"borrowing-capacity-calculator": "toolBorrowingCapacity",
	"borrowing-capacity": "toolBorrowingCapacity",
	"how-much-can-i-borrow": "toolBorrowingCapacity",
	"quanto-posso-pedir-emprestado": "toolBorrowingCapacity",
	"toolmortgagetransfer": "toolMortgageTransfer",
	"mortgagetransfercalculator": "toolMortgageTransfer",
	"mortgage-transfer-calculator": "toolMortgageTransfer",
	"mortgage-switch-calculator": "toolMortgageTransfer",
	"mortgage-transfer": "toolMortgageTransfer",
	"simulador-transferencia-credito-habitacao": "toolMortgageTransfer",
	"toolraterevision": "toolRateRevision",
	"raterevisioncalculator": "toolRateRevision",
	"rate-revision-calculator": "toolRateRevision",
	"rate-revision": "toolRateRevision",
	"variable-rate-payment-calculator": "toolRateRevision",
	"simulador-revisao-taxa-credito": "toolRateRevision",
	"toolcarloan": "toolCarLoan",
	"carloancalculator": "toolCarLoan",
	"car-loan": "toolCarLoan",
	"credito-automovel": "toolCarLoan",
	"toolinflation": "toolInflation",
	"inflation-calculator": "toolInflation",
	"toolsavingscertificates": "toolSavingsCertificates",
	"certificados-de-aforro": "toolSavingsCertificates",
	"certificados-de-aforro-serie-f": "toolSavingsCertificates",
	"savings-certificates": "toolSavingsCertificates",
	"treasury-bonds": "toolTreasuryBonds",
	"toolpurchasetaxes": "toolPurchaseTaxes",
	"imt-calculator": "toolPurchaseTaxes",
	"simulador-imt": "toolPurchaseTaxes",
	"toolyouthmortgage": "toolYouthMortgage",
	"credito-habitacao-jovem": "toolYouthMortgage",
	"toolpersonalloan": "toolPersonalLoan",
	"personalloancalculator": "toolPersonalLoan",
	"personal-loan-calculator": "toolPersonalLoan",
	"personal-loan": "toolPersonalLoan",
	"simulador-credito-pessoal": "toolPersonalLoan",
	"credito-pessoal": "toolPersonalLoan",
	"toolpropertytax": "toolPropertyTax",
	"imi-calculator": "toolPropertyTax",
	"imi-property-tax": "toolPropertyTax",
	"imi": "toolPropertyTax",
	"toolnetsalary": "toolNetSalary",
	"net-salary-calculator": "toolNetSalary",
	"net-salary": "toolNetSalary",
	"salario-liquido": "toolNetSalary",
	"toolchristmasallowance": "toolChristmasAllowance",
	"christmas-allowance": "toolChristmasAllowance",
	"subsidio-de-natal": "toolChristmasAllowance",
	"toolholidayallowance": "toolHolidayAllowance",
	"holiday-allowance": "toolHolidayAllowance",
	"subsidio-de-ferias": "toolHolidayAllowance",
	"toolwithholdingtables": "toolWithholdingTables",
	"irs-withholding-tables": "toolWithholdingTables",
	"tabelas-de-irs": "toolWithholdingTables",
	"tabelas-irs": "toolWithholdingTables",
	"toolirsannual": "toolIrsAnnual",
	"irs-annual-calculator": "toolIrsAnnual",
	"irs-refund-calculator": "toolIrsAnnual",
	"irs-anual": "toolIrsAnnual",
	"reembolso-de-irs": "toolIrsAnnual",
	"toolunemploymentbenefit": "toolUnemploymentBenefit",
	"unemployment-benefit-calculator": "toolUnemploymentBenefit",
	"unemployment-benefit": "toolUnemploymentBenefit",
	"subsidio-de-desemprego": "toolUnemploymentBenefit",
	"toolsickpay": "toolSickPay",
	"sick-pay-calculator": "toolSickPay",
	"sick-pay": "toolSickPay",
	"subsidio-de-doenca": "toolSickPay",
	"baixa-medica": "toolSickPay",
	"tooldismissalcompensation": "toolDismissalCompensation",
	"dismissal-compensation": "toolDismissalCompensation",
	"compensacao-por-despedimento": "toolDismissalCompensation",
	"toolvehicletax": "toolVehicleTax",
	"iuc-calculator": "toolVehicleTax",
	"vehicle-tax": "toolVehicleTax",
	"iuc": "toolVehicleTax",
	"toolisv": "toolIsv",
	"isv-calculator": "toolIsv",
	"isv": "toolIsv",
	"imposto-sobre-veiculos": "toolIsv",
	"toolpropertycapitalgains": "toolPropertyCapitalGains",
	"capital-gains-calculator": "toolPropertyCapitalGains",
	"mais-valias": "toolPropertyCapitalGains",
	"toolstatepension": "toolStatePension",
	"state-pension-calculator": "toolStatePension",
	"state-pension": "toolStatePension",
	"pensao-de-reforma": "toolStatePension",
	"toolretirementdate": "toolRetirementDate",
	"retirement-age-calculator": "toolRetirementDate",
	"retirement-date": "toolRetirementDate",
	"idade-da-reforma": "toolRetirementDate",
	"toolsp500history": "toolSp500History",
	"sp500-historical-returns": "toolSp500History",
	"tooleuribor": "toolEuribor",
	"euribor": "toolEuribor",
	"euribor-today": "toolEuribor",
	"euribor-hoje": "toolEuribor",
	"tooldepositrateindex": "toolDepositRateIndex",
	"deposit-rate-index": "toolDepositRateIndex",
	"indice-depositos-a-prazo": "toolDepositRateIndex",
	"tooltermdepositoffers": "toolTermDepositOffers",
	"term-deposit-offers": "toolTermDepositOffers",
	"comparador-depositos-a-prazo": "toolTermDepositOffers",
	"toolfreebankaccounts": "toolFreeBankAccounts",
	"free-bank-accounts": "toolFreeBankAccounts",
	"contas-gratuitas": "toolFreeBankAccounts",
	"toolremuneratedaccounts": "toolRemuneratedAccounts",
	"savings-accounts": "toolRemuneratedAccounts",
	"contas-poupanca": "toolRemuneratedAccounts",
	"toolfinancialinsurance": "toolFinancialInsurance",
	"financial-insurance": "toolFinancialInsurance",
	"seguros-financeiros": "toolFinancialInsurance",
	"toolbrokerfees": "toolBrokerFees",
	"broker-fees": "toolBrokerFees",
	"comparador-corretoras": "toolBrokerFees",
	"toolpprcomparison": "toolPprComparison",
	"ppr-comparison": "toolPprComparison",
	"comparador-de-ppr": "toolPprComparison",
	"toolelectricityindex": "toolElectricityIndex",
	"electricity-price-index": "toolElectricityIndex",
	"indice-da-eletricidade": "toolElectricityIndex",
	"toolelectricitytariffcomparison": "toolElectricityTariffComparison",
	"electricity-tariff-comparison": "toolElectricityTariffComparison",
	"comparador-tarifarios-eletricidade": "toolElectricityTariffComparison",
	"toolfuelprices": "toolFuelPrices",
	"fuel-prices": "toolFuelPrices",
	"preco-dos-combustiveis": "toolFuelPrices",
	"toolappliancecost": "toolApplianceCost",
	"appliance-cost-calculator": "toolApplianceCost",
	"appliance-cost": "toolApplianceCost",
	"consumo-eletrodomesticos": "toolApplianceCost",
	"tooltripcost": "toolTripCost",
	"trip-cost-calculator": "toolTripCost",
	"trip-cost": "toolTripCost",
	"custo-da-viagem": "toolTripCost",
	"toolgoldprice": "toolGoldPrice",
	"gold-price": "toolGoldPrice",
	"preco-do-ouro": "toolGoldPrice",
	"toolrentupdate": "toolRentUpdate",
	"rent-update-calculator": "toolRentUpdate",
	"rent-increase-calculator": "toolRentUpdate",
	"atualizacao-de-rendas": "toolRentUpdate",
	"aumento-da-renda": "toolRentUpdate",
	"toolinvestmenttax": "toolInvestmentTax",
	"toolcryptotax": "toolCryptoTax",
	"crypto-tax": "toolCryptoTax",
	"imposto-criptoativos": "toolCryptoTax",
	"toolvatexemption": "toolVatExemption",
	"vat-exemption": "toolVatExemption",
	"isencao-iva": "toolVatExemption",
	"artigo-53": "toolVatExemption",
	"toolcategorybregime": "toolCategoryBRegime",
	"category-b-regime": "toolCategoryBRegime",
	"simplified-vs-organised-accounting": "toolCategoryBRegime",
	"contabilidade-organizada": "toolCategoryBRegime",
	"shares-etf-tax": "toolInvestmentTax",
	"investment-tax": "toolInvestmentTax",
	"imposto-acoes-etfs": "toolInvestmentTax",
	"mais-valias-acoes-etfs": "toolInvestmentTax",
	"toolchildcare": "toolChildcare",
	"childcare-costs": "toolChildcare",
	"custo-da-creche": "toolChildcare",
	"creche-gratuita": "toolChildcare",
	"toolparentalleave": "toolParentalLeave",
	"parental-leave-calculator": "toolParentalLeave",
	"parental-leave": "toolParentalLeave",
	"licenca-parental": "toolParentalLeave",
	"subsidio-parental": "toolParentalLeave",
	"toolporta65": "toolPorta65",
	"porta-65": "toolPorta65",
	"porta-65-jovem": "toolPorta65",
	"simulador-porta-65": "toolPorta65",
	"renda-jovem": "toolPorta65",
	"toolfamilyallowance": "toolFamilyAllowance",
	"toolrecibosverdes": "toolRecibosVerdes",
	"recibos-verdes": "toolRecibosVerdes",
	"portugal-recibos-verdes-calculator": "toolRecibosVerdes",
	"family-allowance-calculator": "toolFamilyAllowance",
	"abono-de-familia": "toolFamilyAllowance",
	"abono-familia": "toolFamilyAllowance",
}

function normalizeRouteLookupKey(value: string): string {
	const token = value
		.trim()
		.split(/[?#]/)[0]
		.split("/")
		.filter(Boolean)
		.pop() ?? value

	return token
		.replace(/([a-z0-9])([A-Z])/g, "$1-$2")
		.replace(/[\s_]+/g, "-")
		.replace(/-{2,}/g, "-")
		.replace(/[^a-zA-Z0-9-]/g, "")
		.toLowerCase()
}

export function resolveToolRouteIdFromLegacy(
	value: string | null | undefined,
	lang: Lang,
): ToolRouteId | undefined {
	if (!value) {
		return undefined
	}

	if ((TOOL_ROUTE_IDS as readonly string[]).includes(value)) {
		return value as ToolRouteId
	}

	const normalized = normalizeRouteLookupKey(value)
	const directMatch = LEGACY_TOOL_ROUTE_ID_BY_KEY[normalized]

	if (directMatch) {
		return directMatch
	}

	for (const routeId of TOOL_ROUTE_IDS) {
		if (normalizeRouteLookupKey(getLocalizedSlug(routeId, lang)) === normalized) {
			return routeId
		}
	}

	return undefined
}

// Calculators with their own page outside /tools, which learn and glossary
// content can name as a related calculator too.
const CALCULATOR_PAGE_ROUTE_IDS = [
	"pageFireCalculator",
] as const satisfies ReadonlyArray<RouteId>

const LEGACY_CALCULATOR_PAGE_ROUTE_ID_BY_KEY: Record<string, RouteId> = {
	fire: "pageFireCalculator",
	"fire-calculator": "pageFireCalculator",
	"page-fire-calculator": "pageFireCalculator",
}

/**
 * Resolves a related calculator named in learn or glossary content: a tool
 * (resolveToolRouteIdFromLegacy) or a calculator page such as FIRE, by key or
 * by its slug in any language.
 */
export function resolveCalculatorRouteIdFromLegacy(
	value: string | null | undefined,
	lang: Lang,
): RouteId | undefined {
	const toolRouteId = resolveToolRouteIdFromLegacy(value, lang)

	if (toolRouteId || !value) {
		return toolRouteId
	}

	const normalized = normalizeRouteLookupKey(value)
	const directMatch = LEGACY_CALCULATOR_PAGE_ROUTE_ID_BY_KEY[normalized]

	if (directMatch) {
		return directMatch
	}

	return CALCULATOR_PAGE_ROUTE_IDS.find((routeId) =>
		SUPPORTED_LANGS.some(
			(slugLang) => normalizeRouteLookupKey(getLocalizedSlug(routeId, slugLang)) === normalized,
		),
	)
}
