import { useState } from "react";
import { CheckboxField } from "@/components/ui/checkbox";
import { Disclosure } from "@/components/ui/disclosure";
import { appSignupUrl } from "@/lib/appLinks";
import {
  PPR_PROJECTION_BOUNDS, PPR_PROJECTION_EXAMPLE, PPR_SCENARIOS,
  projectPpr, validatePprProjection, type ProjectionField,
} from "@/lib/calculators/pprProjection";
import { PPR_TAX_RULES, PPR_TAX_RULES_REVIEWED, pprRedemptionRates } from "@/lib/calculators/pprComparison";
import { createPprFormat } from "@/lib/calculators/pprFormat";
import { useTranslations } from "@/lib/reactTranslations";
import { numberFormatter } from "@/lib/numberFormat";
import CalculatorInput from "./CalculatorInput";

const k = (key: string) => `tools.pprComparison.projection.${key}`;

export default function PprProjectionComp({ onUse }: { onUse: () => void }) {
  const { t, locale } = useTranslations();
  const { eur, rate, date } = createPprFormat(t, locale);
  const rates = pprRedemptionRates();
  const ruleValues = {
    years: String(PPR_TAX_RULES.minYearsPerContribution), firstHalf: rate(PPR_TAX_RULES.firstHalfShare),
    clawback: rate(PPR_TAX_RULES.clawbackPerYear), legalEffective: rate(rates.legal),
    otherRate: rate(rates.outside[0].rate), reducedRate: rate(rates.outside[1].rate),
    lowestRate: rate(rates.outside[2].rate),
    reducedAfter: String(rates.outside[1].afterYears), lowestAfter: String(rates.outside[2].afterYears),
  };
  const [input, setInput] = useState({ ...PPR_PROJECTION_EXAMPLE, deductionUsedPct: 0 });
  const errors = validatePprProjection(input);
  const result = projectPpr(input);
  const update = (field: ProjectionField, value: number) => {
    onUse();
    setInput((current) => ({ ...current, [field]: value }));
  };
  const field = (name: ProjectionField) => {
    const [min, max] = PPR_PROJECTION_BOUNDS[name];
    return <CalculatorInput key={name} id={`ppr-projection-${name}`} label={t(k(`fields.${name}`))}
      value={input[name]} min={min} max={max} kind={name === "initial" || name === "monthly" ? "amount" : "decimal"} step={name === "age" || name === "years" ? 1 : 0.01}
      prefix={name === "initial" || name === "monthly" ? "€" : undefined}
      suffix={name.endsWith("Pct") ? "%" : undefined}
      onChange={(value) => update(name, value)}
      error={errors.includes(name) ? t(k(name === "age" || name === "years" ? "integerError" : "error"), {
        min: numberFormatter(locale).format(min), max: numberFormatter(locale).format(max),
      }) : undefined}
    />;
  };

  return (
    <section aria-labelledby="ppr-projection" className="mt-12">
      <h2 id="ppr-projection" className="text-2xl font-semibold tracking-tight text-foreground">{t(k("title"))}</h2>
      <p className="mt-2 max-w-3xl text-sm text-muted-foreground">{t(k("intro"))}</p>
      <div className="mt-5 grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
        <div className="space-y-5 rounded-card border border-border bg-background p-5 sm:p-6">
          <div className="grid gap-5 sm:grid-cols-2">
            {(["initial", "monthly", "years", "age", "returnPct", "yearlyFeePct"] as const).map(field)}
          </div>
          <p className="text-sm text-muted-foreground">{t(k("returnHelp"))}</p>
          <Disclosure variant="plain" summary={t(k("feesAndDeductions"))}>
            <div className="mt-4 grid gap-5 sm:grid-cols-2">
              {(["entryFeePct", "exitFeePct", "deductionUsedPct"] as const).map(field)}
              <CheckboxField label={t(k("retired"))} checked={input.retired} onChange={(retired) => {
                onUse(); setInput((current) => ({ ...current, retired }));
              }} />
            </div>
            <p className="mt-3 text-sm text-muted-foreground">{t(k("deductionHelp"))}</p>
          </Disclosure>
        </div>
        <div className="min-w-0 space-y-5" aria-live="polite">
          {!result ? <p role="status" className="text-sm text-muted-foreground">{t(k("invalid"))}</p> : <>
            <dl className="grid grid-cols-2 gap-5 border-b border-border pb-5">
              {([
                ["capital", result.capital], ["contributions", result.contributions],
                ["fees", result.entryFees + result.yearlyFees + result.exitFee], ["deductions", result.deductions],
              ] as const).map(([label, amount]) => <div key={label}>
                <dt className="text-sm text-muted-foreground">{t(k(label))}</dt>
                <dd className="mt-1 break-words font-mono text-lg font-semibold text-foreground sm:text-xl">{eur(amount)}</dd>
              </div>)}
            </dl>
            <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={t(k("scenarioCaption"))}>
              <table className="w-full text-left text-sm">
                <caption className="mb-3 text-left font-semibold text-foreground">{t(k("scenarioCaption"))}</caption>
                <thead className="border-b border-border text-xs text-muted-foreground"><tr>
                  {["scenario", "tax", "reversal", "net"].map((key) => <th key={key} scope="col" className="px-2 py-2 first:pl-0">{t(k(key))}</th>)}
                </tr></thead>
                <tbody className="divide-y divide-border">
                  {PPR_SCENARIOS.map((key) => {
                    const scenario = result.scenarios[key];
                    return <tr key={key}>
                      <th scope="row" className="py-3 pr-2 font-medium text-foreground">{t(k(`scenarios.${key}`))}</th>
                      {scenario.eligible ? <>
                        <td className="whitespace-nowrap px-2 py-3 font-mono">{eur(scenario.tax)}<span className="block text-xs text-muted-foreground">{rate(scenario.rate)}</span></td>
                        <td className="whitespace-nowrap px-2 py-3 font-mono">{eur(scenario.reversal)}</td>
                        <td className="whitespace-nowrap px-2 py-3 font-mono font-semibold">{eur(scenario.net)}</td>
                      </> : <td colSpan={3} className="px-2 py-3 text-xs text-muted-foreground">{t(k("ineligible"))}</td>}
                    </tr>;
                  })}
                </tbody>
              </table>
            </div>
            <p className="text-sm text-muted-foreground">{t(k("netHelp"), ruleValues)}</p>
            <p className="text-sm text-muted-foreground">{t(k("holding"), { share: rate(result.firstHalfPct), years: String(input.years), age: String(input.age + input.years) })}</p>
            <Disclosure variant="plain" summary={t(k("annual"))}>
              <table className="mt-3 w-full text-left text-sm">
                <caption className="sr-only">{t(k("annual"))}</caption>
                <thead><tr>{["year", "contributions", "capital"].map((key) => <th key={key} scope="col" className="py-2 font-medium">{t(k(key))}</th>)}</tr></thead>
                <tbody className="divide-y divide-border">{result.timeline.map((point) => <tr key={point.year}>
                  <th scope="row" className="py-2 font-mono font-normal">{point.year}</th>
                  <td className="py-2 font-mono">{eur(point.contributions)}</td>
                  <td className="py-2 font-mono">{eur(point.capital)}</td>
                </tr>)}</tbody>
              </table>
            </Disclosure>
          </>}
        </div>
      </div>
      <div className="mt-5 space-y-3 text-sm text-muted-foreground">
        <p>{t(k("conditions"), ruleValues)}</p>
        <p>{t(k("method"))}</p>
        <p>{t(k("scope"), { date: date(PPR_TAX_RULES_REVIEWED) })}</p>
        <a href={appSignupUrl(locale)} className="inline-flex min-h-11 items-center font-medium text-primary underline underline-offset-4">{t(k("appLink"))}</a>
      </div>
    </section>
  );
}
