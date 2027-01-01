import { describe, expect, it } from "vitest";
import type { Lang } from "@/lib/i18nLocale";
import { getTranslations } from "@/lib/translations";
import { classifyMatch, locales, scanClaims, scanContent } from "../../scripts/claims-alignment.mjs";

describe("public claims alignment", () => {
  // Scans every source file and locale catalogue (about 25 MB, under a second locally). A loaded
  // CI runner has taken over 5 s, past Vitest's default; 30 s leaves room and still ends a hang.
  it("finds no unsupported claims in active source or locale mirrors", { timeout: 30_000 }, () => {
    expect(scanClaims().filter(({ classification }) => classification === "claim")).toEqual([]);
  });

  it("fails on an unsupported claim planted in a source file or in a locale mirror", () => {
    const catalogue = JSON.stringify({ lp: { hero: { title: "Your money, in one place" } } }, null, 2);
    const files: Record<string, string> = {
      "src/components/pages/HomePage.astro": "<p>Connect your bank in 90 seconds.</p>",
      "src/locales/en/common.json": catalogue,
      "public/locales/en/common.json": catalogue.replace("in one place", "with bank-level encryption"),
    };
    const claims = scanClaims(Object.keys(files), (file) => files[file])
      .filter(({ classification }) => classification === "claim");

    expect(claims).toEqual([
      { file: "src/components/pages/HomePage.astro", rule: "setup/import timing", text: "in 90 seconds", classification: "claim" },
      { file: "public/locales/en/common.json", rule: "unsupported security/legal guarantee", text: "bank-level encryption", classification: "claim" },
    ]);
  });

  it("gives files with the same content every match, each classified by its own path", () => {
    // A locale mirror is byte-identical to its catalogue, so the scan matches it once; the
    // calculator's crypto copy, a competitor's cells and the file's own rules still apply per file.
    const content = JSON.stringify({
      tools: { cryptoTax: { title: "Crypto tax calculator" } },
      lp: {
        compareFinary: { rows: { investments: "Crypto exchanges", hosting: "Stored in the EU" } },
        hero: { title: "Track crypto in real time, set up in 2 minutes" },
      },
    }, null, 2);
    const files = [
      "src/locales/en/common.json",
      "public/locales/en/common.json",
      "src/lib/landing.test.ts",
      "src/components/pages/HomePage.astro",
    ];
    const reads: string[] = [];
    const matches = scanClaims(files, (file) => {
      reads.push(file);
      return content;
    });

    expect(reads).toEqual(files);
    expect(matches).toEqual(files.flatMap((file) => scanContent(file, content)));
    const claimsIn = (file: string) =>
      matches.filter((match) => match.file === file && match.classification === "claim").map(({ text }) => text);
    expect(claimsIn("public/locales/en/common.json")).toEqual(claimsIn("src/locales/en/common.json"));
    expect(claimsIn("public/locales/en/common.json")).toEqual(["in 2 minutes", "real time", "crypto"]);
    expect(claimsIn("src/lib/landing.test.ts")).toEqual([]);
    // Outside a catalogue the calculator's and the competitor's words are WonderMoney's claims too.
    expect(claimsIn("src/components/pages/HomePage.astro")).toEqual([
      "in 2 minutes", "real time", "Crypto", "Crypto", "crypto", "Stored in the EU",
    ]);
  });

  it("classifies non-active matches instead of treating them as product claims", () => {
    expect(classifyMatch("src/lib/providerClient.ts")).toBe("technical");
    expect(classifyMatch("docs/historical-launch.md")).toBe("historical");
    expect(classifyMatch("src/lib/routes.test.ts")).toBe("not-claim");
    expect(classifyMatch("src/components/pages/HomePage.astro")).toBe("claim");
    expect(classifyMatch("src/lib/resources/curatedLists/events.ts")).toBe("not-claim");
    expect(classifyMatch("src/lib/resources/curatedLists/page.ts")).toBe("claim");
    expect(classifyMatch("src/locales/en/common.json", "Disconnect your bank immediately.")).toBe("not-claim");
    expect(classifyMatch("src/lib/envelope.ts", 'import { createHmac } from "node:crypto";')).toBe("technical");
    expect(classifyMatch("src/components/ToolFeedback.tsx", "const feedbackId = window.crypto.randomUUID();")).toBe("technical");
    expect(classifyMatch("src/layouts/Layout.astro", 'crossorigin="anonymous"')).toBe("technical");
    expect(classifyMatch("src/lib/hairline/kernel.js")).toBe("technical");
    expect(classifyMatch("src/lib/hairline/figures/jar.js")).toBe("technical");
    expect(classifyMatch("src/lib/hairline/articleFigures.ts")).toBe("claim");
  });

  it("reads \"segundo plano\" as the background, not as seconds", () => {
    const matches = scanContent("src/components/Claim.astro", [
      "A importação corre em segundo plano.",
      "La importación se ejecuta en segundo plano.",
      "Liga o banco em 30 segundos.",
      "Conecta en segundos.",
    ].join("\n"));

    expect(matches.map(({ text }) => text)).toEqual(["em 30 segundos", "en segundos"]);
  });

  it("allows crypto wording only for the standalone tax calculator's copy and route metadata", () => {
    const catalogue = JSON.stringify({
      tools: { cryptoTax: { title: "Crypto tax calculator", result: { title: "Crypto gains" } }, other: { title: "Track crypto" } },
      lp: { portfolio: { title: "Track crypto" } },
    }, null, 2);
    expect(scanContent("src/locales/en/common.json", catalogue).map(({ classification }) => classification))
      .toEqual(["not-claim", "not-claim", "claim", "claim"]);
    expect(scanContent("src/locales/en/common.json", JSON.stringify({ lp: { cryptoTax: "Track crypto" } })).map(({ classification }) => classification))
      .toEqual(["claim"]);
    expect(scanContent("src/components/landing/FeaturePortfolio.tsx", "Track crypto")[0].classification).toBe("claim");
    expect(scanContent("llms-en.txt", "- [Crypto tax](https://wonder.money/en/tools/portugal-crypto-capital-gains-calculator): Estimate crypto gains").every(({ classification }) => classification === "not-claim")).toBe(true);
    expect(scanContent("llms-en.txt", "- [Crypto tax](https://wonder.money/en/tools/portugal-crypto-capital-gains-calculator.md): Estimate crypto gains").every(({ classification }) => classification === "not-claim")).toBe(true);
    expect(scanContent("llms-en.txt", "- [Crypto tracking](https://wonder.money/en/features/portfolio): Track crypto").every(({ classification }) => classification === "claim")).toBe(true);
    expect(scanContent("src/lib/routes.ts", 'en: "portugal-crypto-capital-gains-calculator"')[0].classification).toBe("not-claim");
    expect(scanContent("src/locales/en/common.json", JSON.stringify({ tools: { cryptoTax: { title: "Real-time crypto tax" } } })).map(({ rule, classification }) => [rule, classification]))
      .toEqual([["instant/live freshness", "claim"], ["crypto positioning", "not-claim"]]);
  });

  it("lets a competitor's cells on a comparison page name its crypto support and data region, and nothing else", () => {
    const catalogue = JSON.stringify({
      lp: {
        comparison: { rows: { investments: { label: "Investments", wonderMoney: "Stocks, ETFs and crypto" } } },
        compareFinary: {
          heroSubtitle: "Finary tracks crypto.",
          rows: { investments: "Crypto exchanges and wallets", hosting: "Its data is stored in the EU", api: "Bank-level encryption" },
          chooseThem1: "You hold crypto",
          chooseUs1: "You don't hold crypto",
          verdict: "Finary is ahead on crypto.",
        },
        portfolio: { title: "Track crypto" },
      },
    }, null, 2);
    const classify = (file: string, content: string) =>
      scanContent(file, content).map(({ rule, text, classification }) => `${rule}: ${text}: ${classification}`);
    const expected = [
      "crypto positioning: crypto: claim",
      "crypto positioning: crypto: claim",
      "crypto positioning: Crypto: not-claim",
      "crypto positioning: crypto: not-claim",
      "crypto positioning: crypto: claim",
      "crypto positioning: crypto: not-claim",
      "crypto positioning: crypto: claim",
      "unsupported security/legal guarantee: Bank-level encryption: claim",
      "data storage location: stored in the EU: not-claim",
    ];

    expect(classify("src/locales/en/common.json", catalogue)).toEqual(expected);
    const entry = `// Generated by scripts/generate-locale-entries.mjs; do not edit.\nself.__WM_TRANSLATIONS__ = self.__WM_TRANSLATIONS__ || {};\nself.__WM_TRANSLATIONS__.en = ${catalogue};\n`;
    expect(classify("src/locales/entries/en.js", entry)).toEqual(expected);
    // The same words outside a catalogue are WonderMoney's claims.
    expect(scanContent("src/components/pages/ComparisonPage.astro", "Finary tracks crypto, stored in the EU").map(({ classification }) => classification))
      .toEqual(["claim", "claim"]);
  });

  it("lets the other apps' cells on the self-hosted apps page name their crypto support, and nothing else", () => {
    const catalogue = JSON.stringify({
      lp: {
        selfHostedApps: {
          apps: {
            ghostfolio: { chooseIf: "You hold crypto", rows: { investments: "Shares and crypto" } },
            wonderMoney: { rows: { needs: "Your crypto" } },
          },
          rows: { needs: "Crypto" },
        },
      },
    }, null, 2);
    expect(scanContent("src/locales/en/common.json", catalogue).map(({ classification }) => classification))
      .toEqual(["claim", "not-claim", "claim", "claim"]);
  });

  it("reads storage in Europe as a claim, and stocks valued daily as not one", () => {
    const storage = [
      "Your data is stored in the EU.",
      "Hosted in Europe.",
      "Dados armazenados na UE.",
      "Datos alojados en Europa.",
      "Données stockées en Europe.",
      "Hébergé dans l'UE.",
      "Daten gespeichert in der EU.",
      "Dati archiviati in Europa.",
      "European data storage.",
    ];
    for (const line of storage) {
      expect(scanContent("src/components/Claim.astro", line).map(({ rule }) => rule), line).toEqual(["data storage location"]);
    }

    const notStorage = [
      "Stocks and ETFs you enter yourself, valued daily",
      "Stocks listed in Europe, with their value",
      "Holdings stored on your own server, at their daily value",
      "Le stock de valeurs européennes",
    ];
    for (const line of notStorage) {
      expect(scanContent("src/components/Claim.astro", line), line).toEqual([]);
    }
  });

  describe("bank credentials", () => {
    const rulesOf = (line: string) =>
      scanContent("src/components/Claim.astro", line).filter(({ classification }) => classification === "claim").map(({ rule }) => rule);

    // What the open banking and net worth pages said until #2103: a bank password handed over, and
    // nothing kept, where the person signs in at the bank and the bank key is kept, encrypted.
    it.each([
      ["en", "WonderMoney reads your accounts through Open Banking with your own credentials — read-only, revocable, and never stored on our servers.", "WonderMoney reads your balances without storing credentials."],
      ["pt", "O WonderMoney lê as tuas contas através do Open Banking com as tuas próprias credenciais — apenas de leitura, revogável e nunca guardadas nos nossos servidores.", "O WonderMoney lê os teus saldos sem guardar credenciais."],
      ["es", "WonderMoney lee tus cuentas a través de Open Banking con tus propias credenciales: solo lectura, revocable y nunca guardadas en nuestros servidores.", "WonderMoney lee tus saldos sin guardar credenciales."],
      ["fr", "WonderMoney lit vos comptes via l'Open Banking avec vos propres identifiants : en lecture seule, révocables, et jamais stockés sur nos serveurs.", "WonderMoney lit vos soldes sans stocker vos identifiants."],
      ["de", "WonderMoney liest Ihre Konten über Open Banking mit Ihren eigenen Zugangsdaten — nur lesend, jederzeit widerrufbar und nie auf unseren Servern gespeichert.", "WonderMoney liest Ihre Salden, ohne Anmeldedaten zu speichern."],
      ["it", "WonderMoney legge i tuoi conti tramite Open Banking con le tue credenziali: sola lettura, revocabile e mai salvata sui nostri server.", "WonderMoney legge i tuoi saldi senza memorizzare credenziali."],
    ])("%s: fails on the retired sentences, for each thing they said", (_locale, intro, step) => {
      expect(rulesOf(intro)).toEqual(["bank login use", "credentials never stored"]);
      expect(rulesOf(step)).toEqual(["credentials never stored"]);
    });

    it.each([
      "Your bank key is never stored.",
      "A chave do teu banco nunca é guardada.",
      "Tu clave bancaria nunca se guarda.",
      "Votre clé n'est jamais conservée.",
      "Ihr Schlüssel wird nie auf dem Server gespeichert.",
      "La tua chiave non viene salvata.",
    ])("fails on a key said not to be stored: %s", (line) => {
      expect(rulesOf(line)).toEqual(["credentials never stored"]);
    });

    it.each(locales)("%s: passes the pages that say where the person signs in and what is kept", (locale) => {
      const t = getTranslations(locale as Lang);
      for (const key of [
        "lp.openBankingApp.featuresIntro", "lp.openBankingApp.feature1Body", "lp.openBankingApp.feature5Body",
        "lp.featureNetWorth.step1Body", "lp.featurePrivacy.principle3Body", "lp.featurePrivacy.faq2A",
        "lp.featureAccounts.faq1A", "lp.adOpenBanking.how1Body", "homepage.faq.faq1.answer",
        "lp.compareFinary.chooseThem2", "lp.compareActualBudget.rows.europeanBanks",
      ]) {
        expect(t(key), key).not.toBe(key);
        expect(rulesOf(t(key)), key).toEqual([]);
      }
    });
  });

  describe("how investments and loans get in", () => {
    const rulesOf = (line: string) =>
      scanContent("src/components/Claim.astro", line).filter(({ classification }) => classification === "claim").map(({ rule }) => rule);

    // What the net worth, fragmentation, personal finance and open banking pages said until #2105. A
    // bank connection brings in the bank's accounts; portfolios are filled in by hand or from a
    // broker's file, and loans by hand.
    it.each([
      ["en", [
        "Link your bank accounts, investment portfolios, and loans via read-only Open Banking.",
        "Link your bank accounts and investment platforms via secure, read-only Open Banking — no more switching apps.",
        "WonderMoney connects to your bank accounts, credit cards, and investment platforms through read-only open banking.",
        "WonderMoney connects to your bank accounts and investment portfolios to calculate your complete net worth automatically.",
        "WonderMoney connects your accounts and investments to show you the number that actually matters.",
        "Connect current accounts, savings, credit cards, and loans via Open Banking.",
        "Current accounts, savings, credit cards, and loans — connect them all through Open Banking and see every balance in one place.",
      ]],
      ["pt", [
        "Liga as tuas contas bancárias, carteiras de investimento e empréstimos via Open Banking só de leitura.",
        "Liga as tuas contas bancárias e plataformas de investimento através de Open Banking seguro e apenas de leitura.",
        "O WonderMoney liga-se às tuas contas bancárias e carteiras de investimento para calcular o teu património líquido completo automaticamente.",
        "Liga contas à ordem, poupanças, cartões de crédito e empréstimos via Open Banking.",
        "Contas à ordem, poupanças, cartões de crédito e empréstimos — liga tudo através do Open Banking e vê cada saldo num só lugar.",
      ]],
      ["es", [
        "Vincula tus cuentas bancarias, carteras de inversión y préstamos mediante Open Banking de solo lectura.",
        "Conecta tus cuentas bancarias y plataformas de inversión mediante Open Banking seguro y de solo lectura.",
        "WonderMoney se conecta a tus cuentas bancarias y carteras de inversión para calcular tu patrimonio neto completo automáticamente.",
        "WonderMoney conecta tus cuentas e inversiones y te muestra el número que de verdad importa.",
        "Conecta cuentas corrientes, ahorros, tarjetas de crédito y préstamos mediante Open Banking.",
        "Cuentas corrientes, ahorros, tarjetas de crédito y préstamos: conéctalos todos mediante Open Banking y ve cada saldo en un solo lugar.",
      ]],
      ["fr", [
        "Reliez vos comptes bancaires, portefeuilles d'investissement et prêts via l'Open Banking en lecture seule.",
        "Connectez vos comptes bancaires et vos plateformes d'investissement via un Open Banking sécurisé, en lecture seule.",
        "WonderMoney se connecte à vos comptes bancaires et portefeuilles d'investissement pour calculer automatiquement votre patrimoine net complet.",
        "WonderMoney relie vos comptes et vos investissements pour vous montrer le chiffre qui compte vraiment.",
        "Connectez comptes courants, épargne, cartes de crédit et prêts via Open Banking.",
        "Comptes courants, épargne, cartes de crédit et prêts — connectez-les tous via Open Banking et retrouvez chaque solde au même endroit.",
      ]],
      ["de", [
        "Verknüpfen Sie Ihre Bankkonten, Investitionsportfolios und Kredite über Nur-Lese-Open-Banking.",
        "Verbinden Sie Ihre Bankkonten und Investmentplattformen über sicheres, reines Lese-Open-Banking.",
        "WonderMoney verbindet sich mit Ihren Bankkonten und Anlagedepots, um Ihr vollständiges Nettovermögen automatisch zu berechnen.",
        "WonderMoney verbindet Ihre Konten und Investitionen und zeigt Ihnen die Zahl, die wirklich zählt.",
        "Verbinden Sie Girokonten, Sparkonten, Kreditkarten und Kredite über Open Banking.",
        "Girokonten, Sparkonten, Kreditkarten und Kredite — verbinden Sie alles über Open Banking und sehen Sie jeden Saldo an einem Ort.",
      ]],
      ["it", [
        "Collega i tuoi conti bancari, portafogli di investimento e prestiti tramite Open Banking in sola lettura.",
        "Collega i tuoi conti bancari e le piattaforme di investimento tramite Open Banking sicuro e in sola lettura.",
        "WonderMoney si connette ai tuoi conti bancari e portafogli di investimento per calcolare il tuo patrimonio netto completo automaticamente.",
        "WonderMoney collega i tuoi conti e investimenti e ti mostra il numero che conta davvero.",
        "Collega conti correnti, risparmi, carte di credito e prestiti tramite Open Banking.",
        "Conti correnti, risparmi, carte di credito e prestiti — collegali tutti tramite Open Banking e vedi ogni saldo in un unico posto.",
      ]],
    ])("%s: fails on every retired sentence", (_locale, lines) => {
      for (const line of lines) expect(rulesOf(line), line).toEqual(["investments or loans linked by the bank"]);
    });

    it.each(locales)("%s: passes the pages that say how each kind gets in, or only that it is tracked", (locale) => {
      const t = getTranslations(locale as Lang);
      for (const key of [
        "lp.featureNetWorth.step1Body", "lp.featureNetWorth.faq1A", "lp.adNetWorth.heroSubtitle", "lp.adNetWorth.how1Body",
        "lp.adFragmentation.how1Body", "lp.adFragmentation.how2Body", "lp.netWorthTracker.heroSubtitle",
        "lp.netWorthTracker.how1Body", "lp.personalFinanceApp.feature1Body", "lp.openBankingApp.feature4Body",
        "lp.howToCalculateNetWorth.autoBody", "lp.fireCalculator.track1Body", "lp.personalFinanceApp.heroSubtitle",
        "homepage.worksWith.body", "homepage.faq.faq8.answer", "global.ctaBanner.description",
      ]) {
        expect(t(key), key).not.toBe(key);
        expect(rulesOf(t(key)), key).toEqual([]);
      }
    });

    it("lets a competitor's cell say its investment accounts are linked, and WonderMoney's column not", () => {
      const line = "Link your bank accounts and investment platforms via Open Banking";
      const catalogue = JSON.stringify({
        lp: { compareFinary: { rows: { investments: line } }, comparison: { rows: { investments: { wonderMoney: line } } } },
      }, null, 2);
      expect(scanContent("src/locales/en/common.json", catalogue).map(({ classification }) => classification)).toEqual(["not-claim", "claim"]);
    });
  });

  it("detects expanded timing, security, and crypto variants", () => {
    const matches = scanContent("src/components/Claim.astro", [
      "Connect in minutes.",
      "Empieza en 3 minutos.",
      "Transactions are available immediately.",
      "Ogni nuova transazione viene letta immediatamente.",
      "Cifrado de nivel bancario.",
      "Ações e cripto.",
    ].join("\n"));

    expect(matches.map(({ rule }) => rule)).toEqual([
      "setup/import timing",
      "setup/import timing",
      "immediate processing",
      "immediate processing",
      "crypto positioning",
      "unsupported security/legal guarantee",
    ]);
    expect(matches.every(({ classification }) => classification === "claim")).toBe(true);
  });
});
