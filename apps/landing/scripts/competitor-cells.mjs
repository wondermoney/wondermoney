/**
 * A competitor's own cells on a comparison page (`/{locale}/compare/<slug>`): its column of the
 * table (`lp.compare<Name>.rows.<row>`), the reasons to choose it (`lp.compare<Name>.chooseThem<n>`)
 * and the verdict, its column on the self-hosted apps, YNAB alternatives and country pages
 * (`lp.<selfHostedApps|ynabAlternatives|portugalApps|spainApps|italyApps|franceApps|germanyApps>.apps.<app>.rows.<row>`, every app but
 * WonderMoney), a bank app's column on a country page (`lp.<country>Apps.bankApps.<bank>.<row>`),
 * and its shorter price in the Europe roundup's table (`lp.bestBudgetingApps.apps.compare<Name>.price`).
 * They describe another product, as its own pages state it, so the claims and offer checks, which
 * guard what WonderMoney says about itself, let them say what that product does: that it tracks
 * crypto or links investment accounts, where it stores data, how long its free trial lasts.
 * WonderMoney's column (`lp.comparison.rows.*`), the reasons to choose WonderMoney and every other
 * key keep every rule.
 */
const competitorCellKey =
  /^lp\.(?:compare[A-Z]\w*\.(?:rows\.\w+|chooseThem\d+|verdict)|(?:selfHostedApps|ynabAlternatives|(?:portugal|spain|italy|france|germany)Apps)\.apps\.(?!wonderMoney\.)\w+\.rows\.\w+|(?:portugal|spain|italy|france|germany)Apps\.bankApps\.\w+\.\w+|bestBudgetingApps\.apps\.compare[A-Z]\w*\.price)$/u;

/** Whether a catalogue key (`lp.compareFinary.rows.investments`) is a competitor's cell. */
export function isCompetitorCell(key) {
  return competitorCellKey.test(key);
}

/** The catalogue with every competitor cell emptied, for checks that read the catalogue's text. */
export function withoutCompetitorCells(catalogue, prefix = "") {
  if (Array.isArray(catalogue)) return catalogue.map((child) => withoutCompetitorCells(child, prefix));
  if (catalogue === null || typeof catalogue !== "object") return catalogue;
  return Object.fromEntries(Object.entries(catalogue).map(([key, child]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    return [key, typeof child === "string" && isCompetitorCell(path) ? "" : withoutCompetitorCells(child, path)];
  }));
}

/**
 * Where each string value of a JSON catalogue sits in `content`, with its key path: `[start, end)`
 * covers the quoted value. Reads the catalogue as tokens, so it also works on a generated entry
 * script (`src/locales/entries/<locale>.js`), whose header holds no quotes; arrays add no key.
 */
export function stringValueRanges(content) {
  const ranges = [];
  const stack = [];
  for (const token of content.matchAll(/"(?:\\.|[^"\\])*"|[{}[\],]/g)) {
    const value = token[0];
    const parent = stack.at(-1);
    if (value === "{" || value === "[") {
      const path = parent ? (parent.key === null ? parent.path : [...parent.path, parent.key]) : [];
      stack.push({ path, key: null, isObject: value === "{", expectingKey: value === "{" });
    } else if (value === "}" || value === "]") {
      stack.pop();
    } else if (value === ",") {
      if (parent?.isObject) parent.expectingKey = true;
    } else if (parent?.expectingKey) {
      parent.key = JSON.parse(value);
      parent.expectingKey = false;
    } else if (parent) {
      const path = parent.key === null ? parent.path : [...parent.path, parent.key];
      ranges.push({ start: token.index, end: token.index + value.length, key: path.join(".") });
    }
  }
  return ranges;
}
