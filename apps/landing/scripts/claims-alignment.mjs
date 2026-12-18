import { readdirSync, readFileSync } from "node:fs";
import { extname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { isCompetitorCell, stringValueRanges } from "./competitor-cells.mjs";

export const locales = ["en", "pt", "es", "fr", "de", "it"];
export const root = fileURLToPath(new URL("../", import.meta.url));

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
];

// A competitor's cells on a comparison page may say it tracks crypto or stores data in a region
// (see competitor-cells.mjs); every other rule still applies to them.
const competitorCellRules = new Set(["crypto positioning", "data storage location"]);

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
