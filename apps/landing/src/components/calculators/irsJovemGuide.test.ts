import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { SUPPORTED_LANGS } from "@/lib/routes";
import { getTranslations } from "@/lib/translations";
import { buildIrsJovemGuide } from "./irsJovemGuide";

const catalogue = (locale: string, dir = "src") => JSON.parse(readFileSync(new URL(`../../../${dir}/locales/${locale}/common.json`, import.meta.url), "utf8")).tools.irsJovem;
it.each(SUPPORTED_LANGS)("keeps IRS Jovem copy, placeholders, mirrors and worked examples complete in %s", locale => {
  const copy = catalogue(locale);
  const en = catalogue("en");
  expect(Object.keys(copy).sort()).toEqual(Object.keys(en).sort());
  expect(catalogue(locale, "public")).toEqual(copy);
  for (const key of Object.keys(en)) {
    expect(copy[key].length).toBeGreaterThan(0);
    expect(copy[key].match(/\{\{\w+\}\}/g)?.sort()).toEqual(en[key].match(/\{\{\w+\}\}/g)?.sort());
  }
  const t = getTranslations(locale);
  for (const mode of ["annual", "payroll"] as const) {
    const values = buildIrsJovemGuide(locale, mode);
    for (const key of ["eligibility", `${mode}Method`, `${mode}Example`, "reviewed"]) {
      expect(t(`tools.irsJovem.${key}`, values)).not.toMatch(/\{\{|tools\.irsJovem/);
    }
  }
});

it("gives the limit for the income of 2026 and of 2027", () => {
  expect(buildIrsJovemGuide("en", "payroll")).toMatchObject({
    cap: "€29,542.15", cap2027: "€30,546.45", monthlyCap: "€2,110.15", monthlyCap2027: "€2,181.89",
  });
});

it("prints independently verified annual and payroll examples", () => {
  expect(buildIrsJovemGuide("en", "annual")).toMatchObject({
    gross: "€28,000.00", exempt: "€14,000.00", specific: "€4,587.09", taxable: "€9,412.91",
    progression: "€23,412.91", standard: "€4,088.27", young: "€1,643.65",
  });
  expect(buildIrsJovemGuide("en", "payroll")).toMatchObject({
    gross: "€2,000.00", standard: "€301.34", taxable: "€500.00", young: "€75.00", net: "€1,705.00",
  });
});
