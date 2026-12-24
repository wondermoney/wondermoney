import { useEffect, useRef, useState } from "react";
import CalculatorInput from "./CalculatorInput";
import CalculatorLayout from "./CalculatorLayout";
import ResultSignupLink from "./ResultSignupLink";
import { Disclosure } from "@/components/ui/disclosure";
import {
  COMPARISON_LIMITS, ELECTRIC_VS_FUEL_EXAMPLE, computeElectricVsFuel,
  type ComparisonField,
} from "@/lib/calculators/electricVsFuel";
import { getPageType, pushGtmEvent } from "@/lib/gtm";
import type { Lang } from "@/lib/i18nLocale";
import { formatMoney, formatNumber } from "@/lib/numberFormat";
import { ReactTranslationsProvider, useTranslations } from "@/lib/reactTranslations";

const k = (key: string) => `tools.electricVsFuel.${key}`;
const costs = ["annualInsurance", "annualTax", "annualMaintenance", "monthlyParking", "monthlyTolls"] as const;
const electricFields = ["consumption", "chargingEfficiency", "homeShare", "homeRate", "publicRate"] as const;
const fuelFields = ["consumption", "fuelRate"] as const;
type Vehicle = "electric" | "fuel";
const moneyFields: ReadonlySet<ComparisonField> = new Set([
  "price", "resaleValue", ...costs, "homeRate", "publicRate", "fuelRate",
]);

export default function ElectricVsFuelCalculatorComp({ locale }: { locale: Lang }) {
  return <ReactTranslationsProvider locale={locale}><ElectricVsFuelCalculator /></ReactTranslationsProvider>;
}

function ElectricVsFuelCalculator() {
  const { t, locale } = useTranslations();
  const [input, setInput] = useState(ELECTRIC_VS_FUEL_EXAMPLE);
  const used = useRef(false);
  const calculation = computeElectricVsFuel(input);
  const valid = calculation.ok;
  const result = calculation.ok ? calculation.result : null;
  const money = (value: number) => formatMoney(locale, value, { decimals: 2 });

  useEffect(() => {
    if (input === ELECTRIC_VS_FUEL_EXAMPLE || !valid || used.current) return;
    used.current = true;
    pushGtmEvent({ event: "tool_used", tool: "electric_vs_fuel", page_type: getPageType() });
  }, [input, valid]);

  const field = (id: ComparisonField, vehicle?: Vehicle) => {
    const path = vehicle ? `${vehicle}.${id}` : id;
    const values: Partial<Record<ComparisonField, number>> = vehicle ? input[vehicle] : input;
    const error = calculation.ok ? undefined : calculation.errors[path];
    const percent = id === "chargingEfficiency" || id === "homeShare";
    const suffix = percent ? "%"
      : id === "annualDistance" ? "km"
        : id === "consumption" ? vehicle === "electric" ? "kWh/100 km" : "L/100 km"
          : id === "homeRate" || id === "publicRate" ? "€/kWh"
            : id === "fuelRate" ? "€/L" : undefined;
    const unitPrice = id === "homeRate" || id === "publicRate" || id === "fuelRate";
    return (
      <CalculatorInput
        key={path}
        id={`electricVsFuel-${path}`}
        label={t(k(`fields.${id === "consumption" ? `${vehicle}Consumption` : id}`))}
        value={values[id] ?? NaN}
        onChange={(next) => setInput((current) => vehicle
          ? { ...current, [vehicle]: { ...current[vehicle], [id]: next } }
          : { ...current, [id]: next })}
        min={id === "ownershipYears" || id === "chargingEfficiency" ? 1 : 0}
        max={COMPARISON_LIMITS[id]}
        kind={unitPrice ? "decimal" : moneyFields.has(id) ? "amount" : id === "annualDistance" ? "whole" : "decimal"}
        step={unitPrice ? 0.001 : id === "consumption" ? 0.1 : 1}
        prefix={moneyFields.has(id) && !unitPrice ? "€" : undefined}
        suffix={suffix}
        error={error ? t(k(`errors.${error}`), { max: formatNumber(locale, COMPARISON_LIMITS[id]) }) : undefined}
      />
    );
  };

  const summary = result ? result.electricSaving === 0 ? t(k("tie"))
    : t(k("saving"), {
      vehicle: t(k(result.electricSaving > 0 ? "electric" : "fuel")),
      saving: money(Math.abs(result.electricSaving)),
    }) : "";
  const costPerKm = (value: number | null) => value === null ? t(k("unavailable"))
    : formatMoney(locale, value, { decimals: 3 });
  const rows: { key: string; electric: string; fuel: string }[] = result ? [
    { key: "energyPer100", electric: money(result.electric.energyPer100), fuel: money(result.fuel.energyPer100) },
    ...(["totalEnergy", "totalRunning", "monthlyRunning", "depreciation", "totalOwnership", "monthlyOwnership"] as const)
      .map((key) => ({ key, electric: money(result.electric[key]), fuel: money(result.fuel[key]) })),
    { key: "costPerKm", electric: costPerKm(result.electric.costPerKm), fuel: costPerKm(result.fuel.costPerKm) },
  ] : [];

  return (
    <CalculatorLayout>
      <div className="space-y-6 rounded-card border border-border bg-background p-6">
        <fieldset className="space-y-4">
          <legend className="mb-3 text-lg font-semibold">{t(k("sharedTitle"))}</legend>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
            {field("annualDistance")}{field("ownershipYears")}
          </div>
        </fieldset>
        {(["electric", "fuel"] as const).map((vehicle) => (
          <fieldset key={vehicle} className="space-y-4 border-t border-border pt-5">
            <legend className="pt-4 text-lg font-semibold">{t(k(vehicle))}</legend>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
              {field("price", vehicle)}{field("resaleValue", vehicle)}
              {(vehicle === "electric" ? electricFields : fuelFields).map((id) => field(id, vehicle))}
            </div>
            <Disclosure variant="plain" summary={t(k("otherCosts"))}
              className="border-t border-border pt-4" summaryClassName="text-foreground hover:no-underline">
              <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
                {costs.map((id) => field(id, vehicle))}
              </div>
            </Disclosure>
          </fieldset>
        ))}
      </div>
      <div className="space-y-5 rounded-card border border-border bg-background p-4 sm:p-6 lg:sticky lg:top-24">
        <h2 className="text-lg font-semibold">{t(k("resultTitle"))}</h2>
        {!result && <p className="text-sm text-muted-foreground">{t(k("errors.summary"))}</p>}
        {result && <>
          <p className="text-sm text-muted-foreground">{t(k(input.ownershipYears === 1 ? "scopeOne" : "scope"), {
            distance: formatNumber(locale, result.totalDistance), years: formatNumber(locale, input.ownershipYears),
          })}</p>
          <table className="w-full text-sm">
            <caption className="sr-only">{t(k("resultTitle"))}</caption>
            <thead><tr className="border-b border-border">
              <td />
              {(["electric", "fuel"] as const).map((vehicle) => (
                <th scope="col" key={vehicle} className="pb-3 pl-2 text-right font-medium">{t(k(vehicle))}</th>
              ))}
            </tr></thead>
            <tbody>{rows.map((row) => (
              <tr key={row.key} className={row.key === "totalOwnership" ? "border-t-2 border-input" : "border-t border-border"}>
                <th scope="row" className="py-3 text-left font-normal">{t(k(`results.${row.key}`))}</th>
                {(["electric", "fuel"] as const).map((vehicle) => (
                  <td key={vehicle} data-testid={`${vehicle}-${row.key}`}
                    className={`py-3 pl-2 text-right font-mono tabular-nums ${row.key === "totalOwnership" ? "font-semibold text-primary" : ""}`}>
                    {row[vehicle]}
                  </td>
                ))}
              </tr>
            ))}</tbody>
          </table>
          <p className="border-t border-border pt-4 font-medium">{summary}</p>
          <p className="text-sm text-muted-foreground">{t(k("cashNote"))}</p>
          <ResultSignupLink topic="budget" />
        </>}
        <p className="sr-only" aria-live="polite" aria-atomic="true">{summary}</p>
      </div>
    </CalculatorLayout>
  );
}
