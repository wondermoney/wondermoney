// @vitest-environment jsdom
import type { ComponentType } from "react";
import { readdirSync, readFileSync } from "node:fs";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import ts from "typescript";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Lang } from "@/lib/i18nLocale";
import { ReactTranslationsProvider } from "@/lib/reactTranslations";

vi.mock("@/lib/gtm", () => ({ pushGtmEvent: () => undefined, getPageType: () => "tools/test" }));

const DIRECTORY = "src/components/calculators";
const modules = import.meta.glob<{ default: ComponentType<{ locale: Lang; onUse?: () => void; kind?: "holiday" }> }>("./*Comp.tsx");

afterEach(cleanup);

/** What the field reads right after `text` is typed into it. */
function read(id: string, text: string): string | null {
  const input = document.getElementById(id) as HTMLInputElement;
  const before = input.value;
  fireEvent.change(input, { target: { value: "" } });
  fireEvent.change(document.getElementById(id)!, { target: { value: text } });
  const value = document.getElementById(id)!.getAttribute("aria-valuenow");
  fireEvent.change(document.getElementById(id)!, { target: { value: before } });
  return value;
}

/** Fields that read "1.500" as 1500 (money and whole quantities), and those that read it as 1.5. */
const CASES: [component: string, thousands: string[], decimals: string[]][] = [
  ["RentUpdateCalculatorComp", ["rentUpdate-rent"], []],
  ["IrsAnnualCalculatorComp", ["irsAnnual-grossAnnual", "irsAnnual-withholding"], []],
  ["RecibosVerdesCalculatorComp", ["rv-services", "rv-goods"], []],
  ["CryptoTaxCalculatorComp", ["cryptoTax-acquisition-0", "cryptoTax-proceeds-0", "cryptoTax-purchaseFees-0", "cryptoTax-saleFees-0"], []],
  ["ParentalLeaveCalculatorComp", ["parentalLeave-mother-reference", "parentalLeave-mother-net"], []],
  ["ChildcareCalculatorComp", ["childcare-quote"], []],
  [
    "TreasuryBondsCalculatorComp",
    ["treasury-nominal", "treasury-purchaseFee", "treasury-couponFee", "treasury-redemptionFee", "treasury-redemptionTax"],
    ["treasury-price", "treasury-couponTaxRate"],
  ],
  ["PprProjectionComp", ["ppr-projection-initial", "ppr-projection-monthly"], ["ppr-projection-returnPct", "ppr-projection-yearlyFeePct"]],
  ["InvestmentTaxCalculatorComp", ["investmentTax-acquisition-0", "investmentTax-realisation-0", "investmentTax-expenses-0"], []],
  ["NetSalaryCalculatorComp", ["netSalary-gross"], ["netSalary-mealDaily"]],
  ["MortgageCalculatorComp", ["mortgageLoanAmount", "mortgageMonthlyFees"], ["mortgageInterestRate"]],
  ["GoldPriceComp", ["gold-offer"], ["gold-grams", "gold-price"]],
  ["TripCostCalculatorComp", ["trip-tolls", "trip-distance"], ["trip-consumption", "trip-price"]],
  ["ElectricVsFuelCalculatorComp", ["electricVsFuel-electric.price", "electricVsFuel-annualDistance"], ["electricVsFuel-electric.homeRate", "electricVsFuel-fuel.fuelRate", "electricVsFuel-electric.homeShare"]],
  ["VehicleTaxCalculatorComp", ["vehicleTax-v1-cc", "vehicleTax-v1-year"], []],
  ["SickPayCalculatorComp", ["sick-gross", "sick-days"], []],
];

/** Text whose last mark precedes exactly three digits: it would read as thousands when retyped. */
const AMBIGUOUS = /^-?[1-9]\d{0,2}[.,]\d{3}$/;

describe("a thousands separator in the calculators", () => {
  it.each(CASES)("%s reads 1.500 by what each field holds", async (component, thousands, decimals) => {
    const { default: Calculator } = await modules[`./${component}.tsx`]();
    for (const locale of ["pt", "en"] as const) {
      render(
        // The provider is for the PPR projection, a section of the comparison page.
        <ReactTranslationsProvider locale={locale}>
          <Calculator locale={locale} onUse={() => undefined} />
        </ReactTranslationsProvider>,
      );
      expect(screen.getAllByRole("spinbutton").length).toBeGreaterThan(0);
      const readAs = (ids: string[], text: string) => ids.map((id) => [id, read(id, text)]);
      for (const text of ["1.500", "1,500", "1 500"]) {
        expect(readAs(thousands, text)).toEqual(thousands.map((id) => [id, "1500"]));
      }
      for (const text of ["1.500", "1,500"]) {
        expect(readAs(decimals, text)).toEqual(decimals.map((id) => [id, "1.5"]));
      }
      cleanup();
    }
  }, 30_000);
});

describe("what an amount field shows", () => {
  it.each(CASES)("%s shows, once left, text that reads back as the number it uses", async (component, thousands) => {
    const { default: Calculator } = await modules[`./${component}.tsx`]();
    render(
      <ReactTranslationsProvider locale="pt">
        <Calculator locale="pt" onUse={() => undefined} />
      </ReactTranslationsProvider>,
    );
    for (const id of thousands) {
      for (const text of ["12.3450", "12,3450", "1234.567"]) {
        const input = () => document.getElementById(id) as HTMLInputElement;
        fireEvent.change(input(), { target: { value: text } });
        fireEvent.blur(input());
        const { value } = input();
        const used = input().getAttribute("aria-valuenow");
        expect(value).not.toMatch(AMBIGUOUS);
        expect(read(id, value)).toBe(used);
        expect(value.replace(",", ".")).toBe(used);
      }
    }
  });

  it.each(Object.keys(modules).filter((path) => !path.includes("PprProjection")))("%s opens with no ambiguous amount", async (path) => {
    const { default: Calculator } = await modules[path]();
    render(<Calculator locale="pt" kind="holiday" />);
    for (const input of screen.queryAllByRole<HTMLInputElement>("spinbutton")) {
      const money = /^[€$](?!\/)/.test(input.parentElement?.textContent ?? "");
      if (money) expect([input.id, input.value]).not.toEqual([input.id, expect.stringMatching(AMBIGUOUS)]);
    }
  }, 30_000);
});

/** Each raw number `Input` in `source`: it reads "1.500" as 1.5 whatever it holds. */
function rawNumberInputs(source: string): string[] {
  const file = ts.createSourceFile("field.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    if (
      (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node))
      && /^(?:Input|input)$/.test(node.tagName.getText())
      && node.attributes.properties.some((property) =>
        ts.isJsxAttribute(property) && property.name.getText() === "type" && /["']number["']/.test(property.initializer?.getText() ?? ""))
    ) found.push(node.getText().replace(/\s+/g, " ").slice(0, 60));
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

/** Each number field in `source` that draws a currency sign, or may draw one, and does not say what it holds. */
function unstated(source: string): string[] {
  const file = ts.createSourceFile("field.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    if (
      (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node))
      && /^(?:NumericInput|CalculatorInput)$/.test(node.tagName.getText())
    ) {
      const attributes = new Map(
        node.attributes.properties.flatMap((property) =>
          ts.isJsxAttribute(property) ? [[property.name.getText(), property.initializer?.getText() ?? ""] as const] : [],
        ),
      );
      const suffix = attributes.get("suffix") ?? "";
      const spreads = node.attributes.properties.some(ts.isJsxSpreadAttribute);
      const currency = attributes.has("prefix") || spreads || /^["'{\s]*(?:€|\$|\\u20AC)["'}\s]*$/i.test(suffix);
      if (currency && !attributes.has("kind")) found.push(attributes.get("id") ?? "(no id)");
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

describe("money fields", () => {
  it("all state their kind, so none falls back to reading 1.500 as 1.5", () => {
    const offenders = readdirSync(DIRECTORY)
      .filter((name) => name.endsWith(".tsx") && !name.includes(".test."))
      .flatMap((name) => unstated(readFileSync(`${DIRECTORY}/${name}`, "utf8")).map((id) => `${name} ${id}`));
    expect(offenders).toEqual([]);
  });

  it("never use a raw number input", () => {
    const offenders = readdirSync(DIRECTORY)
      .filter((name) => name.endsWith(".tsx") && !name.includes(".test."))
      .flatMap((name) => rawNumberInputs(readFileSync(`${DIRECTORY}/${name}`, "utf8")).map((tag) => `${name} ${tag}`));
    expect(offenders).toEqual([]);
    expect(rawNumberInputs(`<><Input type="number" /><Input type={date ? 'date' : 'number'} /><Input type="text" /><XAxis type="number" /></>`))
      .toHaveLength(2);
  });

  it("are found by their currency sign", () => {
    expect(unstated(`<>
      <NumericInput id="a" prefix="€" />
      <CalculatorInput id="b" suffix="€" />
      <CalculatorInput id="c" prefix={money ? "€" : undefined} />
      <CalculatorInput id="d" {...units} />
      <CalculatorInput id="e" prefix="€" kind="amount" />
      <CalculatorInput id="f" suffix="€/kWh" />
      <CalculatorInput id="g" suffix="%" />
    </>`)).toEqual(['"a"', '"b"', '"c"', '"d"']);
  });
});
