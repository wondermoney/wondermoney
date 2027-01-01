import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseDocument } from "yaml";
import { computeHomePurchaseCash, HOME_PURCHASE_EXAMPLE } from "@/lib/calculators/purchaseTaxes";
import { getRelatedContentTools } from "@/lib/relatedContentTools";
import { resolveCalculatorRouteIdFromLegacy, toLocalizedPath } from "@/lib/routes";
import { getTranslations } from "@/lib/translations";
import { buildGuides } from "@/lib/contentEntries";
import { guideSchema, type GuideData } from "./schemas";

/**
 * The cash-to-buy-a-home guide states, in the reader's words, the bill the purchase taxes
 * calculator computes. Its figures come from `computeHomePurchaseCash` on `HOME_PURCHASE_EXAMPLE`
 * (the calculator's own starting values), so this test reads the two Markdown files and checks
 * every stated amount against that function: a rate or a band that changes in the engine without
 * the guide following it fails here.
 */
const FILES = {
  pt: "guides/pt/dinheiro-para-comprar-casa.md",
  en: "guides/en/cash-needed-to-buy-a-home.md",
} as const;

const ROUTE_IDS = ["toolPurchaseTaxes", "toolYouthMortgage", "toolSavingsGoal"] as const;

type Locale = keyof typeof FILES;

function read(file: string) {
  const source = readFileSync(new URL(file, import.meta.url), "utf8");
  const match = /^---\n([\s\S]*?\n)---\n?([\s\S]*)$/.exec(source);
  if (!match) throw new Error(`${file} does not start with --- frontmatter ---`);
  const document = parseDocument(match[1], { customTags: ["timestamp"], merge: true, schema: "core" });
  if (document.errors.length > 0) throw new Error(`${file}: ${document.errors[0].message}`);
  return { data: guideSchema.parse(document.toJS()) as GuideData, body: match[2] };
}

const guides = { pt: read(FILES.pt), en: read(FILES.en) };

const calculation = computeHomePurchaseCash(HOME_PURCHASE_EXAMPLE);
if (!calculation.ok) throw new Error("The home purchase example does not compute");
const bill = calculation.result;

const young = computeHomePurchaseCash({ ...HOME_PURCHASE_EXAMPLE, young: true });
if (!young.ok) throw new Error("The home purchase example does not compute with the young exemption");
const youngBill = young.result;

const round2 = (value: number) => Math.round(value * 100) / 100;
const commissions = round2(bill.dossier + bill.appraisalFee + bill.otherCharges);

/** Matches an amount as the guide writes it: `61 485,64 €` in pt, `€61,485.64` in en. */
function amount(locale: Locale, euros: number) {
  const [whole, decimals] = euros.toFixed(2).split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, locale === "pt" ? "[ .\\u00a0]" : ",");
  const tail = decimals === "00" ? `(?:[.,]00)?` : locale === "pt" ? `,${decimals}` : `\\.${decimals}`;
  return locale === "pt" ? new RegExp(`\\b${grouped}${tail}\\s?€`) : new RegExp(`€\\s?${grouped}${tail}`);
}

describe("cash to buy a home guide", () => {
  it("states the whole bill of the calculator's worked example", () => {
    const figures = {
      downPayment: bill.downPayment,
      loan: bill.loan,
      imt: bill.imt,
      stampPurchase: bill.stampPurchase,
      stampLoan: bill.stampLoan,
      taxesTotal: bill.taxesTotal,
      registration: bill.registration,
      mortgageRegistration: bill.mortgageRegistration,
      commissions,
      stampOnCommissions: bill.stampOnCommissions,
      bankCharges: bill.bankCharges,
      beyondFinanced: bill.beyondFinanced,
      totalFinanced: bill.totalFinanced,
      totalCash: bill.totalCash,
      youngTotalFinanced: youngBill.totalFinanced,
      youngSaving: youngBill.youngSaving,
    };

    const missing: string[] = [];
    for (const locale of ["pt", "en"] as const) {
      for (const [name, euros] of Object.entries(figures)) {
        if (euros === undefined) continue;
        if (!amount(locale, euros).test(guides[locale].body)) {
          missing.push(`${locale}: ${name} (${euros}) should read as ${amount(locale, euros)}`);
        }
      }
    }
    expect(missing).toEqual([]);
  });

  it("quotes the young buyer's limits the calculator applies", () => {
    // The full exemption limit is the end of the calculator's first young band (mainland), which
    // the guide states in words; the partial limit is where the exemption stops.
    for (const locale of ["pt", "en"] as const) {
      expect(amount(locale, 338_141).test(guides[locale].body), `${locale} full limit`).toBe(true);
      expect(amount(locale, 676_185).test(guides[locale].body), `${locale} partial limit`).toBe(true);
      expect(amount(locale, 108_792).test(guides[locale].body), `${locale} first IMT band`).toBe(true);
    }
  });

  it("names the three tools of the scenario in both locales", () => {
    for (const locale of ["pt", "en"] as const) {
      const resolved = guides[locale].data.relatedCalculators.map(
        (value) => resolveCalculatorRouteIdFromLegacy(value, locale),
      );
      expect(resolved, locale).toEqual([...ROUTE_IDS]);
    }
    // The parity check matches translations by category and calculators, so both must agree.
    expect(guides.pt.data.category).toBe(guides.en.data.category);
    expect(guides.pt.data.relatedCalculators).toEqual(guides.en.data.relatedCalculators);
  });

  it("pairs the guide's reader with the savings goal for the down payment", () => {
    for (const locale of ["pt", "en"] as const) {
      const direct = ROUTE_IDS.slice(0, 2).map((routeId) => ({ href: toLocalizedPath(routeId, locale) }));
      const paired = getRelatedContentTools(direct, locale, getTranslations(locale));
      expect(paired, locale).toContainEqual(
        expect.objectContaining({ href: toLocalizedPath("toolSavingsGoal", locale) }),
      );
    }
  });

  it("carries its sources, dated", () => {
    for (const locale of ["pt", "en"] as const) {
      const references = guides[locale].data.references;
      expect(references.length, locale).toBeGreaterThanOrEqual(6);
      const urls = references.map((reference) => reference.url ?? "");
      for (const host of ["portaldasfinancas.gov.pt", "diariodarepublica.pt", "bportugal.pt", "cgd.pt"]) {
        expect(urls.some((url) => url.includes(host)), `${locale} cites ${host}`).toBe(true);
      }
      expect(guides[locale].body).toMatch(/2026-12-01|1 de dezembro de 2026|1 December 2026/);
      expect(guides[locale].body).toMatch(/1 de janeiro de 2027|1 January 2027/);
    }
  });

  it("is published as a learn guide in both locales", () => {
    const entries = Object.entries(FILES).map(([locale, file]) => ({
      id: `${locale}/${file.split("/")[2].replace(/\.md$/, "")}`,
      data: guides[locale as Locale].data,
      body: guides[locale as Locale].body,
    }));
    const built = buildGuides(entries, []);
    expect(built.map((guide) => guide.slug).sort()).toEqual(["cash-needed-to-buy-a-home", "dinheiro-para-comprar-casa"]);
    for (const guide of built) expect(guide.category).toBe("tax");
    for (const locale of ["pt", "en"] as const) {
      expect(guides[locale].body.length, `${locale} body`).toBeGreaterThan(3000);
    }
  });
});
