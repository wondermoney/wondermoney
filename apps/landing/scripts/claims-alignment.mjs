import { readdirSync, readFileSync } from "node:fs";
import { extname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { isCompetitorCell, stringValueRanges } from "./competitor-cells.mjs";

export const locales = ["en", "pt", "es", "fr", "de", "it"];
export const root = fileURLToPath(new URL("../", import.meta.url));

// The words each locale uses to say an account is linked, for the rule on investments and loans; one
// entry per locale, in the order of `locales`. `\b` only knows ASCII letters, hence `start`.
const start = String.raw`(?<!\p{L})`;
const bankLinkedKinds = [
  {
    link: "(?:connect|link|sync)(?:s|ing)?",
    kind: String.raw`(?:invest(?:ment|ing)\w*|portfolios?|broker\w*|loans?|mortgages?)`,
    via: "(?:via|through|over|with|using)",
    linkThem: "(?:connect|link|sync) (?:them|it|everything)",
    linksYour: String.raw`connects (?:to )?your [^.,\n"]{0,40}\band(?: your)?`,
  },
  {
    link: "(?:liga|conecta|sincroniza)(?:r|s|-te)?",
    kind: String.raw`(?:investimentos?|carteiras?|corretoras?|empréstimos?)`,
    via: "(?:via|através d[eo]|por|pelo|com o)",
    linkThem: "(?:liga|conecta|sincroniza)(?:-[ao]s)?",
    linksYour: String.raw`liga(?:-se)? (?:às |aos |as |os )?(?:tuas|teus) [^.,\n"]{0,40}\be(?: às| aos| as| os)?(?: tuas| teus)?`,
  },
  {
    link: "(?:conecta|vincula|sincroniza)(?:r|s)?",
    kind: String.raw`(?:inversi(?:ón|ones)|carteras?|brókers?|préstamos?|hipotecas?)`,
    via: "(?:mediante|vía|a través de|por|con)",
    linkThem: "(?:conécta|víncula|sincroníza)(?:l[ao]s?)",
    linksYour: String.raw`(?:se )?conecta (?:a )?tus [^.,\n"]{0,40}\b[ye](?: a)?(?: tus)?`,
  },
  {
    link: "(?:connecte[rz]?|relie[rz]?|synchronise[rz]?)",
    kind: String.raw`(?:investissements?|portefeuilles?|courtiers?|prêts?)`,
    via: "(?:via|par|grâce à|avec)",
    linkThem: "(?:connectez|reliez|synchronisez)-les",
    linksYour: String.raw`(?:se connecte à|connecte|relie) vos [^.,\n"]{0,40}\bet(?: à)?(?: vos)?`,
  },
  {
    link: "(?:verbinde[nt]|verknüpf(?:en|t)|synchronisier(?:en|t))",
    kind: String.raw`(?:Invest\w*|Anlagedepots?|Depots?|Portfolios?|Brokern?|Kredite?n?|Hypotheken?)(?!\p{L})`,
    via: "(?:über|per|mit|via)",
    linkThem: "(?:verbinden|verknüpfen|synchronisieren) Sie (?:sie|alles|alle)",
    linksYour: String.raw`verbindet (?:sich mit )?Ihren? [^.,\n"]{0,40}\bund(?: Ihren?)?`,
  },
  {
    link: "(?:collega(?:re)?|connett[ei](?:re)?|sincronizza(?:re)?)",
    kind: String.raw`(?:investiment[io]|portafogl(?:io|i)|broker|prestit[io]|mutu[io])`,
    via: "(?:tramite|via|attraverso|con)",
    linkThem: "(?:collega|sincronizza)l[ieao]",
    linksYour: String.raw`(?:si (?:connette|collega) ai|collega i) tuoi [^.,\n"]{0,40}\be(?: ai| i)?(?: tuoi)?`,
  },
];

// "em/en segundo plano" is "in the background" in Portuguese and Spanish, not a timing claim.
const prohibitedPatterns = [
  ["setup/import timing", /90\s*(?:seconds?|segundos?|secondes?|Sekunden?|secondi)|\b(?:in|within|under|em|en|dans|unter|weniger als|menos de|moins de|meno di)\s+(?:(?:\d+|a few|few|poucos|poucas|quelques|wenigen|pochi|poche)\s+)?(?:minutes?|minutos?|minuten|minuti|seconds?|segundos?(?!\s+plano)|secondes?|sekunden?|secondi)\b|\b\d+\s*(?:minutes?|minutos?|minuten|minuti)\b/gimu],
  ["immediate processing", /\b(?:immediately|imediatamente|inmediatamente|immédiatement|immediatamente|sofort|umgehend|subito|de inmediato)\b/gimu],
  ["instant/live freshness", /real[- ]time|tempo real|tiempo real|temps réel|\bechtzeit\b|tempo reale/gimu],
  ["crypto positioning", /\b(?:crypto(?:currenc(?:y|ies))?|cripto(?:moedas?|monedas?|valute)?|crypto-monnaies?|krypto(?:währungen?)?|cryptomonnaies?)\b/gimu],
  ["quantified adoption", /thousands of Europeans|milhares de europeus|miles de europeos|milliers d['’]Européens|Tausenden von Europäern|migliaia di europei/gimu],
  ["Europe-only positioning", /Europe(?:an)?[- ]only|only (?:available )?(?:in|for) Europe|apenas (?:na|para a) Europa|solo (?:en|para) Europa|uniquement (?:en|pour) (?:l['’])?Europe|nur (?:in|für) Europa|solo (?:in|per) Europa/gimu],
  ["unsupported security/legal guarantee", /bank[- ]level (?:encryption|security)|(?:encryption|security) (?:at )?bank[- ]level|(?:cifrado|seguridad) de nivel bancario|(?:encriptação|segurança) de nível bancário|(?:chiffrement|sécurité) de niveau bancaire|(?:verschlüsselung|sicherheit) auf bankniveau|(?:crittografia|sicurezza) di livello bancario|256[- ]bit|256 bits?|end-to-end|ponta a ponta|extremo a extremo|bout en bout|durchgehend verschlüsselt|anonym(?:ous|ized|ised|amente|isiert|isée|izada|izado)?|(?:GDPR|RGPD|DSGVO)[- ]?(?:compliant|conforme|konform)|(?:conforme|conformidad|conformidade|cumplimiento|conformité)\D{0,15}(?:GDPR|RGPD)|(?:never|nunca|jamais|niemals|non)\s+(?:sell|share|sold|shared|vend\w*|partilh\w*|compart\w*|partag\w*|verkauf\w*|weitergegeben|condiv\w*)/gimu],
  // Where data is stored: the region and the French verb must be whole words, so "stocks and ETFs
  // ... valued" (the "ue" of "valued") is not a storage claim.
  ["data storage location", /European data storage|(?:stored|hosted|storage)[^\n]{0,35}\b(?:Europe|EU\b)|(?:armazenad|alojad)[^\n]{0,35}\b(?:Europa|UE\b)|(?:almacenad|alojad)[^\n]{0,35}\b(?:Europa|UE\b)|(?:stock(?:é|e[rz]\b|age)|héberg)[^\n]{0,35}\b(?:Europe|UE\b)|(?:gespeichert|gehostet)[^\n]{0,35}\b(?:Europa|EU\b)|(?:archiviat|hosted)[^\n]{0,35}\b(?:Europa|UE\b)/gimu],
  // The person signs in at their own bank, so no copy says WonderMoney reads accounts "with your
  // credentials". One alternative per locale, in the order of `locales`.
  ["bank login use", new RegExp([
    String.raw`(?:WonderMoney|\bwe)\s+(?:(?:reads?|access(?:es)?|connects?|links?|syncs?|logs? in|signs? in)\b[^.\n"]{0,100}\bwith|uses?)\s+your\s+(?:own\s+)?(?:bank(?:ing)?\s+)?(?:credentials|logins?|passwords?)`,
    String.raw`WonderMoney\s+(?:(?:lê|acede|liga|sincroniza|entra)[^.\n"]{0,100}\scom|usa|utiliza)\s+as\s+tuas\s+(?:próprias\s+)?(?:credenciais|palavras-passe)`,
    String.raw`WonderMoney\s+(?:(?:lee|accede|se conecta|conecta|vincula|sincroniza|entra)\s[^.\n"]{0,100}\bcon|usa|utiliza)\s+tus\s+(?:propias\s+)?(?:credenciales|contraseñas)`,
    String.raw`WonderMoney\s+(?:(?:lit|accède|se connecte|relie|synchronise)\s[^.\n"]{0,100}\bavec|utilise)\s+vos\s+(?:propres\s+)?(?:identifiants|mots de passe)`,
    String.raw`WonderMoney\s+(?:(?:liest|verbindet|greift|synchronisiert|meldet)\s[^.\n"]{0,100}\bmit\s+Ihren|(?:nutzt|verwendet)\s+Ihre)\s+(?:eigenen\s+)?(?:Bank-?)?(?:Zugangsdaten|Anmeldedaten|Passwörter)`,
    String.raw`WonderMoney\s+(?:(?:legge|accede|si collega|collega|sincronizza)\s[^.\n"]{0,100}\bcon|usa|utilizza)\s+le\s+tue\s+(?:proprie\s+)?(?:credenziali|password)`,
  ].join("|"), "gimu")],
  // The bank key a person sets up is kept, encrypted, so no copy says credentials, keys or tokens
  // are never stored. "WonderMoney never sees your bank password" is true, and passes. In French
  // "enregistrer une clé" is also to register one, so that verb counts only for the login.
  ["credentials never stored", new RegExp([
    String.raw`\b(?:credentials|logins?|keys?|tokens?)\b[^.\n"]{0,60}\b(?:never|not)\s+(?:stored|saved|kept)\b`,
    String.raw`\b(?:never|without|not|doesn['’]t|don['’]t)\s+(?:stor(?:es?|ing)|sav(?:es?|ing)|keep(?:s|ing)?)\s+(?:(?:your|any|the)\s+)?(?:own\s+)?(?:bank(?:ing)?\s+)?(?:credentials|logins?|keys?|tokens?)\b`,
    String.raw`\b(?:credenciais|logins?|chaves?|tokens?)\b[^.\n"]{0,60}\s(?:nunca|não)\s+(?:(?:são|é|ficam?)\s+)?(?:guardad|armazenad)[ao]s?\b`,
    String.raw`\b(?:sem|nunca|não)\s+(?:guarda|armazena)\w*\s+(?:(?:as?|os?)\s+)?(?:(?:tuas?|teus?)\s+)?(?:credenciais|logins?|chaves?|tokens?)\b`,
    String.raw`\b(?:credenciales|claves?|tokens?)\b[^.\n"]{0,60}\b(?:nunca|no)\s+(?:se\s+)?(?:guarda|almacena)\w*`,
    String.raw`\b(?:sin|nunca|no)\s+(?:guarda|almacena)\w*\s+(?:(?:las?|los|tus?)\s+)?(?:credenciales|claves?|tokens?)\b`,
    String.raw`\b(?:identifiants|clés?|jetons?)\s[^.\n"]{0,60}\b(?:jamais|pas|non)\s+(?:stock|conserv)\w*|\bidentifiants\s[^.\n"]{0,60}\b(?:jamais|pas|non)\s+enregistr\w*`,
    String.raw`\b(?:sans\s+(?:stocker|conserver)|ne\s+(?:stocke|conserve)\s+(?:jamais|pas))\s+(?:(?:vos|votre|les|de|aucune?)\s+)?(?:identifiants|clés?|jetons?)|\b(?:sans\s+enregistrer|n['’]enregistre\s+(?:jamais|pas))\s+(?:(?:vos|les)\s+|d['’])?identifiants`,
    String.raw`(?:Zugangsdaten|Anmeldedaten|Schlüssel|\bTokens?)\b[^.\n"]{0,60}\b(?:nie|niemals|nicht)\s+(?:[^\s."]+\s+){0,4}gespeichert`,
    String.raw`\bohne\s+(?:[^\s."]+\s+){0,2}(?:Zugangsdaten|Anmeldedaten|Schlüssel|Tokens?)\s+zu\s+speichern|\bspeichert\s+(?:nie\s+|niemals\s+|keine\s+)(?:Ihre\s+)?(?:Zugangsdaten|Anmeldedaten|Schlüssel|Tokens?)`,
    String.raw`\b(?:credenziali|chiav[ei]|token)\b[^.\n"]{0,60}\b(?:mai|non)\s+(?:(?:sono|è|vengono|viene)\s+)?(?:salvat|memorizzat|conservat|archiviat)[aeio]\b`,
    String.raw`\b(?:senza\s+(?:salvare|memorizzare|conservare)|non\s+(?:salva|memorizza|conserva)(?:\s+mai)?)\s+(?:(?:le|la|i)\s+)?(?:(?:tue|tua|tuoi)\s+)?(?:credenziali|chiav[ei]|token)\b`,
  ].join("|"), "gimu")],
  // A bank connection brings in the bank's accounts. Portfolios are filled in by hand or from a
  // broker's file and loans by hand, so no copy says either is linked through Open Banking, nor that
  // WonderMoney connects to them.
  ["investments or loans linked by the bank", new RegExp(bankLinkedKinds.flatMap(({ link, kind, via, linkThem, linksYour }) => [
    // "Link your bank accounts, portfolios and loans via Open Banking"
    String.raw`${start}${link}\b[^.\n"]{0,100}${start}${kind}[^.\n"]{0,30}\s${via}\s[^.\n"]{0,40}open[- ]banking`,
    // "Current accounts and loans — connect them all through Open Banking"
    String.raw`${start}${kind}\s*[—–:,-]\s*${linkThem}\s[^.\n"]{0,15}${via}\s[^.\n"]{0,40}open[- ]banking`,
    // "WonderMoney connects to your bank accounts and portfolios"
    String.raw`WonderMoney\s+${linksYour}\s(?:${kind}|[^\s.,"]+\s+${kind})`,
  ]).join("|"), "gimu")],
];

// A competitor's cells on a comparison page may say it tracks crypto, stores data in a region or
// links investment accounts (see competitor-cells.mjs); every other rule still applies to them.
const competitorCellRules = new Set(["crypto positioning", "data storage location", "investments or loans linked by the bank"]);

const ignoredFiles = new Set([
  "scripts/claims-alignment.mjs",
  "scripts/check-claims-alignment.mjs",
  "src/lib/claimsAlignment.test.ts",
]);

const walk = (directory) => readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
  const path = join(directory, entry.name);
  if (entry.isDirectory()) return entry.name.startsWith(".") ? [] : walk(path);
  return [path];
});

export function classifyMatch(file, context = "") {
  if (/(?:^|\/)(?:docs|plans|archive|historical)(?:\/|$)/i.test(file)) return "historical";
  if (/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(file)) return "not-claim";
  if (/\bfrom\s+["']node:crypto["']|crossorigin=["']anonymous["']/iu.test(context)) return "technical";
  if (/\.[cm]?[jt]sx?$/.test(file) && /^\s*const\s+\w+\s*=\s*window\.crypto\.randomUUID\(\);?\s*$/.test(context)) return "technical";
  if (/\.(?:ts|tsx|js|jsx)$/.test(file) && /(?:adapter|client|schema|type|mock|fixture)/i.test(file)) return "technical";
  // The vendored Hairline kernel and the figure scripts: drawing code, none of it page copy
  // (a figure's accessible label comes from the locale files).
  if (/^src\/lib\/hairline\/(?:figures\/)?[\w-]+\.js$/.test(file)) return "technical";
  // The curated lists' data modules describe outside podcasts, books, courses, forums and events
  // (a webinar's length, a book's title, a forum's rule on crypto), never WonderMoney. Their page
  // copy, in the locale files, and page.ts and index.ts are still checked.
  if (/^src\/lib\/resources\/curatedLists\/(?!index\.ts$|page\.ts$)[\w-]+\.ts$/.test(file)) return "not-claim";
  if (/(?:disconnect|revoke|widerruf|trenn|desconect|revog|déconnect|révoqu|disconnett|revoc)[^\n]{0,80}(?:immediately|imediatamente|inmediatamente|immédiatement|immediatamente|sofort|umgehend|subito|de inmediato)/iu.test(context)) return "not-claim";
  return "claim";
}

export function activeFiles() {
  const localeFiles = locales.flatMap((locale) => [
    `src/locales/${locale}/common.json`,
    `public/locales/${locale}/common.json`,
  ]);
  const sourceFiles = walk(join(root, "src"))
    .filter((file) => [".astro", ".ts", ".tsx", ".js", ".jsx"].includes(extname(file)))
    .map((file) => relative(root, file));
  return [...new Set([...localeFiles, ...sourceFiles])].filter((file) => !ignoredFiles.has(file));
}

/** A locale catalogue, its `public/locales` mirror or its generated entry script. */
const catalogueFile = /^(?:(?:src|public)\/locales\/(?:en|pt|es|fr|de|it)\/common\.json|src\/locales\/entries\/(?:en|pt|es|fr|de|it)\.js)$/;

// Only this calculator's namespace may describe cryptoassets; app feature copy remains guarded.
// Tokenize JSON structure so identical words elsewhere, generated entries and compact JSON
// cannot accidentally inherit the exception. Quoted braces are consumed as string tokens.
// Applies to catalogue files only (`classifyMatches` checks the path).
function cryptoTaxRange(content) {
  const stack = [];
  let start = null;
  for (const token of content.matchAll(/"(?:\\.|[^"\\])*"|[{}[\],]/g)) {
    const value = token[0];
    const parent = stack.at(-1);
    if (value === "{" || value === "[") {
      const path = parent ? [...parent.path, parent.key] : [];
      stack.push({ path, key: null, expectingKey: value === "{" });
      if (path.length === 2 && path[0] === "tools" && path[1] === "cryptoTax") start = token.index;
    } else if (value === "}" || value === "]") {
      if (start !== null && parent?.path.length === 2 && parent.path[0] === "tools" && parent.path[1] === "cryptoTax") {
        return [start, token.index + 1];
      }
      stack.pop();
    } else if (value === ",") {
      if (parent) parent.expectingKey = true;
    } else if (parent?.expectingKey) {
      parent.key = JSON.parse(value);
      parent.expectingKey = false;
    }
  }
  return null;
}

/**
 * Every pattern's matches in `content`, with the line each sits on. None of it depends on the
 * file, so `scanClaims` finds them once for each distinct content: a locale mirror under
 * `public/locales` is byte-identical to its catalogue under `src/locales`. The calculator's range
 * and the competitor cells are tokenized on first use, and only for a catalogue that has a match.
 */
function findMatches(content) {
  const matches = [];
  for (const [rule, pattern] of prohibitedPatterns) {
    pattern.lastIndex = 0;
    for (const match of content.matchAll(pattern)) {
      const lineStart = content.lastIndexOf("\n", match.index) + 1;
      const lineEnd = content.indexOf("\n", match.index);
      const context = content.slice(lineStart, lineEnd === -1 ? content.length : lineEnd);
      matches.push({ rule, index: match.index, text: match[0], context });
    }
  }
  let calculatorRange;
  let competitorCells;
  return {
    matches,
    calculatorRange: () => (calculatorRange ??= { value: cryptoTaxRange(content) }).value,
    competitorCells: () => (competitorCells ??= stringValueRanges(content).filter(({ key }) => isCompetitorCell(key))),
  };
}

/** Classifies the matches `findMatches` found as they read in `file`. */
function classifyMatches(file, found) {
  const catalogue = catalogueFile.test(file);
  return found.matches.map(({ rule, index, text, context }) => {
    const calculatorRange = rule === "crypto positioning" && catalogue ? found.calculatorRange() : null;
    const calculatorCopy = calculatorRange && index >= calculatorRange[0] && index < calculatorRange[1];
    const calculatorRoute = file === "src/lib/routes.ts" && /"(?:portugal-crypto-capital-gains-calculator|krypto-gewinnsteuer-rechner-portugal|calcolatore-imposte-crypto-portogallo|crypto-tax)"/.test(context);
    const calculatorListing = /^llms-(?:en|pt|es|fr|de|it)\.txt$/.test(file) && /^- \[[^\]\n]+\]\(https:\/\/wonder\.money\/(?:en\/tools\/portugal-crypto-capital-gains-calculator|pt\/tools\/simulador-imposto-criptoativos|es\/tools\/calculadora-impuestos-criptoactivos-portugal|fr\/tools\/calculateur-impot-cryptoactifs-portugal|de\/tools\/krypto-gewinnsteuer-rechner-portugal|it\/tools\/calcolatore-imposte-crypto-portogallo)(?:\.md)?\): /.test(context);
    const competitorCell = catalogue && competitorCellRules.has(rule)
      && found.competitorCells().some(({ start, end }) => index >= start && index < end);
    const classification = (rule === "crypto positioning" && (calculatorCopy || calculatorRoute || calculatorListing)) || competitorCell
      ? "not-claim" : classifyMatch(file, context);
    return { file, rule, text, classification };
  });
}

export function scanContent(file, content) {
  return classifyMatches(file, findMatches(content));
}

const readActiveFile = (file) => readFileSync(join(root, file), "utf8");

/** Scans each file once; `read` returns a file's content (tests pass their own). */
export function scanClaims(files = activeFiles(), read = readActiveFile) {
  const found = new Map();
  return files.flatMap((file) => {
    const content = read(file);
    let matches = found.get(content);
    if (!matches) found.set(content, matches = findMatches(content));
    return classifyMatches(file, matches);
  });
}
