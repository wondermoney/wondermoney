import { useEffect, useRef, useState } from "react";
import CalculatorInput from "./CalculatorInput";
import CalculatorLayout from "./CalculatorLayout";
import CalculatorResult from "./CalculatorResult";
import ResultSaveCard from "./ResultSaveCard";
import { SelectField } from "@/components/ui/selectField";
import {
  EARLY_MIN_CONTRIBUTION_YEARS,
  PENSION_HORIZON_AGE_MONTHS,
  STATE_PENSION_COMPARISON_EXAMPLE,
  STATE_PENSION_EXAMPLE,
  STATE_PENSION_LIMITS,
  STATE_PENSION_RULES,
  STATE_PENSION_SOURCES,
  STATE_PENSION_YEARS,
  VERY_LONG_CAREER_YEARS,
  compareStatePension,
  computeStatePension,
  hadFortyYearsAt60,
  type StatePensionComparison,
  type StatePensionComparisonDate,
  type StatePensionComparisonErrors,
  type StatePensionInput,
  type StatePensionScenario,
  type StatePensionYear,
} from "@/lib/calculators/statePension";
import { getPageType, pushGtmEvent } from "@/lib/gtm";
import type { Lang } from "@/lib/i18nLocale";
import { formatMoney, numberFormatter } from "@/lib/numberFormat";
import { toLocalizedPath } from "@/lib/routes";
import { ReactTranslationsProvider, useTranslations } from "@/lib/reactTranslations";

const k = (key: string) => `tools.statePension.${key}`;
export const SIMULATOR_URL = STATE_PENSION_SOURCES.simulator;

export default function StatePensionCalculatorComp({ locale }: { locale: Lang }) {
  return (
    <ReactTranslationsProvider locale={locale}>
      <StatePensionCalculator />
    </ReactTranslationsProvider>
  );
}

function StatePensionCalculator() {
  const { t, locale } = useTranslations();
  const [input, setInput] = useState<StatePensionInput>(STATE_PENSION_EXAMPLE);
  const [compare, setCompare] = useState<StatePensionComparisonDate>(STATE_PENSION_COMPARISON_EXAMPLE);
  const used = useRef(false);
  const calculation = computeStatePension(input);
  const valid = calculation.ok;
  const errors = calculation.ok ? {} : calculation.errors;
  const result = calculation.ok ? calculation.result : null;
  const comparisonOutcome = valid ? compareStatePension(input, compare) : null;
  const comparison = comparisonOutcome?.ok ? comparisonOutcome.result : null;
  const compareErrors: StatePensionComparisonErrors =
    comparisonOutcome && !comparisonOutcome.ok ? comparisonOutcome.errors : {};

  useEffect(() => {
    const atExample = input === STATE_PENSION_EXAMPLE && compare === STATE_PENSION_COMPARISON_EXAMPLE;
    if (atExample || !valid || used.current) return;
    used.current = true;
    // Metadata only: never the salary, the years, the age or the result.
    pushGtmEvent({ event: "tool_used", tool: "state_pension", page_type: getPageType() });
  }, [input, compare, valid]);

  const money = (cents: number) => formatMoney(locale, cents / 100, { decimals: 2 });
  const percent = (bp: number, digits = 2) =>
    `${numberFormatter(locale, { maximumFractionDigits: digits }).format(bp / 100)}%`;
  const update = <K extends keyof StatePensionInput>(key: K, value: StatePensionInput[K]) =>
    setInput((current) => ({ ...current, [key]: value }));
  const err = (field: keyof typeof errors, params?: Record<string, string>) =>
    errors[field] ? t(k(`errors.${errors[field]}`), params) : undefined;
  const compareErr = (field: keyof StatePensionComparisonErrors, params?: Record<string, string>) => {
    const code = compareErrors[field];
    if (!code) return undefined;
    // A date the career cannot reach has its own message: the years are the form's, not the field's.
    if (code === "tooLongForAge") return t(k("compare.unreachable"), { years: String(input.years) });
    if (code === "notOpen") return t(k("compare.notOpen"), { years: String(input.years), normal: normalAge });
    return t(k(`errors.${code}`), params);
  };
  const l = STATE_PENSION_LIMITS;
  const ageLabel = (months: number) =>
    t(k("ageValue"), { years: String(Math.floor(months / 12)), months: String(months % 12) });
  const year = String(input.year);
  const rules = STATE_PENSION_RULES[input.year];
  const normalAge = ageLabel(rules.normalAgeMonths);
  // The regime only turns on the 40 years once the person is 61 or older at retirement.
  const asksFortyYears =
    input.years >= EARLY_MIN_CONTRIBUTION_YEARS && input.ageYears * 12 + input.ageMonths >= 61 * 12;

  const adjustmentText = (() => {
    if (!result) return "";
    const months = String(result.adjustmentMonths);
    if (result.adjustment === "early") {
      const penalty = percent(result.penaltyBp);
      return result.earlyRoute === "former"
        ? t(k("result.adjustment.earlyFormer"), {
            months, penalty, year,
            factor: numberFormatter(locale, { minimumFractionDigits: 4 }).format(rules.sustainabilityFactorBp / 10_000),
          })
        : t(k("result.adjustment.early"), { months, penalty });
    }
    if (result.adjustment === "late") {
      return t(k(result.bonusCapped ? "result.adjustment.lateCapped" : "result.adjustment.late"), {
        months, bonus: percent(result.bonusBp),
      });
    }
    return t(k("result.adjustment.none"));
  })();
  const referenceText = result
    ? t(k(result.referenceAgeMonths < rules.normalAgeMonths ? "result.agePersonal" : "result.ageNormal"), {
        reference: ageLabel(result.referenceAgeMonths), normal: normalAge, year,
      })
    : "";

  return (
    <CalculatorLayout>
      <div className="space-y-5 rounded-card border border-border bg-background p-6">
        <p className="rounded-md bg-muted p-3 text-sm text-muted-foreground">{t(k("result.estimate"))}</p>
        <SelectField
          id="state-pension-year"
          label={t(k("fields.year"))}
          value={year}
          options={STATE_PENSION_YEARS.map((value) => ({ value: String(value), label: String(value) }))}
          onChange={(value) => update("year", Number(value) as StatePensionYear)}
          help={t(k("help.year"), { normal: normalAge })}
        />
        <CalculatorInput
          id="state-pension-gross"
          label={t(k("fields.grossMonthly"))}
          value={input.grossMonthly}
          onChange={(value) => update("grossMonthly", value)}
          min={0}
          kind="amount"
          max={l.grossMonthly}
          prefix="€"
          helpText={t(k("help.gross"))}
          error={err("grossMonthly", { min: formatMoney(locale, 0.01, { decimals: 2 }), max: formatMoney(locale, l.grossMonthly, { decimals: 0 }) })}
        />
        <CalculatorInput
          id="state-pension-years"
          label={t(k("fields.years"))}
          value={input.years}
          onChange={(value) => update("years", value)}
          min={0}
          max={l.yearsMax}
          helpText={t(k("help.years"))}
          error={err("years", { min: "15", max: String(Math.max(0, input.ageYears - 16)) })}
        />
        <CalculatorInput
          id="state-pension-age-years"
          label={t(k("fields.ageYears"))}
          value={input.ageYears}
          onChange={(value) => update("ageYears", value)}
          min={60}
          max={70}
          helpText={t(k("help.age"))}
          error={err("ageYears", { min: "60", max: "70" })}
        />
        <CalculatorInput
          id="state-pension-age-months"
          label={t(k("fields.ageMonths"))}
          value={input.ageMonths}
          onChange={(value) => update("ageMonths", value)}
          min={0}
          max={11}
          error={err("ageMonths", { min: "0", max: input.ageYears === 70 ? "0" : "11" })}
        />
        {asksFortyYears && (
          <SelectField<"at60" | "later">
            id="state-pension-forty"
            label={t(k("fields.fortyYears"))}
            value={hadFortyYearsAt60(input) ? "at60" : "later"}
            options={(["at60", "later"] as const).map((value) => ({ value, label: t(k(`fortyOptions.${value}`)) }))}
            onChange={(value) => update("fortyYearsAt60", value === "at60")}
            help={t(k("help.fortyYears"))}
          />
        )}
        <div className="space-y-5 border-t border-border pt-5">
          <CalculatorInput
            id="state-pension-compare-years"
            label={t(k("compare.fieldYears"))}
            value={compare.ageYears}
            onChange={(value) => setCompare((current) => ({ ...current, ageYears: value }))}
            min={60}
            max={70}
            helpText={t(k("compare.help"), { normal: normalAge, year })}
            error={compareErr("compareAgeYears", { min: "60", max: "70" })}
          />
          <CalculatorInput
            id="state-pension-compare-months"
            label={t(k("compare.fieldMonths"))}
            value={compare.ageMonths}
            onChange={(value) => setCompare((current) => ({ ...current, ageMonths: value }))}
            min={0}
            max={11}
            error={compareErr("compareAgeMonths", { min: "0", max: compare.ageYears === 70 ? "0" : "11" })}
          />
        </div>
      </div>
      <div className="space-y-5 rounded-card border border-border bg-background p-6 lg:sticky lg:top-24">
        <div aria-live="polite" aria-atomic="true">
          {result ? (
            <>
              {/* The answer heads the ledger below, as CalculatorResult sets a leading highlight. */}
              <p className="text-sm font-medium text-foreground">{t(k("result.monthly"))}</p>
              <p
                id="state-pension-monthly"
                className="mt-1 font-mono text-2xl font-semibold leading-tight tracking-tight text-primary sm:text-3xl"
              >
                {money(result.monthlyCents)}
              </p>
            </>
          ) : !calculation.ok && calculation.notOpen ? (
            <div id="state-pension-not-open" className="space-y-2 text-sm">
              <p className="font-medium text-foreground">
                {t(k("result.notOpen"), { years: String(input.years), year, normal: normalAge })}
              </p>
              <p className="text-muted-foreground">{t(k("result.otherRoutes"))}</p>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">{t(k("errors.summary"))}</p>
          )}
        </div>
        {result && (
          <>
            <div className="-mt-2 border-t border-border">
            <CalculatorResult
              items={[
                { label: t(k("result.replacement")), value: percent(result.replacementBp, 1) },
                { label: t(k("result.statutory")), value: money(result.statutoryCents) },
                { label: t(k("result.rate")), value: percent(result.globalRateBp) },
                { label: t(k("result.netPension")), value: money(result.netPensionCents) },
                { label: t(k("result.netPay")), value: money(result.netPayCents) },
                {
                  label: t(k("result.gap")),
                  value: result.gapCents > 0 ? `−${money(result.gapCents)}` : money(0),
                },
              ]}
            />
            </div>
            <p className="rounded-md bg-muted p-3 text-sm text-muted-foreground">
              {referenceText} {adjustmentText}
              {result.adjustment === "early" && input.years >= VERY_LONG_CAREER_YEARS ? ` ${t(k("result.veryLong"))}` : ""}
              {result.floor === "minimum" ? ` ${t(k("result.floorApplied"), { year })}` : ""}
            </p>
            <p className="text-sm text-muted-foreground">
              {result.gapCents > 0 ? t(k("result.gapSome"), { gap: money(result.gapCents) }) : t(k("result.gapNone"))}
            </p>
            {comparison && <Comparison comparison={comparison} />}
            <ResultSaveCard />
          </>
        )}
        <p className="text-sm text-muted-foreground">
          {t(k("result.limits"))}{" "}
          <a href={SIMULATOR_URL} rel="noopener" className="font-medium text-primary underline underline-offset-4 hover:opacity-80">
            {t(k("result.simulatorLink"))}
          </a>
        </p>
        <p className="text-sm">
          <a href={toLocalizedPath("pageFireCalculator", locale)} className="font-medium text-primary underline underline-offset-4 hover:opacity-80">
            {t(k("result.fireLink"))}
          </a>
        </p>
      </div>
    </CalculatorLayout>
  );
}

/**
 * The two retirement dates side by side: the date in the form and the one compared against it,
 * on the same salary and the same years of contributions, with the monthly pension, the pension
 * received by the horizon age and the age at which the later date has paid out more in total.
 */
function Comparison({ comparison }: { comparison: StatePensionComparison }) {
  const { t, locale } = useTranslations();
  const money = (cents: number) => formatMoney(locale, cents / 100, { decimals: 2 });
  const ageLabel = (months: number) =>
    t(k("ageValue"), { years: String(Math.floor(months / 12)), months: String(months % 12) });
  const horizonYears = String(PENSION_HORIZON_AGE_MONTHS / 12);

  const { entered, alternative, earlier, breakEvenAgeMonths, ahead } = comparison;
  const sameDate = earlier === null;
  const difference = Math.abs(entered.cumulativeCents - alternative.cumulativeCents);

  let outcomeText: string;
  if (sameDate) outcomeText = t(k("compare.sameDate"));
  else if (breakEvenAgeMonths !== null) {
    outcomeText = t(k("compare.breakEven"), {
      years: String(Math.floor(breakEvenAgeMonths / 12)),
      months: String(breakEvenAgeMonths % 12),
    });
  } else {
    outcomeText = t(k("compare.noBreakEven"), { age: horizonYears });
  }

  const totalsText =
    ahead === "tie"
      ? t(k("compare.aheadTie"), { age: horizonYears })
      : t(k(ahead === earlier ? "compare.aheadEarlier" : "compare.aheadLater"), {
          age: horizonYears,
          more: money(difference),
        });

  return (
    <section className="space-y-3 border-t border-border pt-4" aria-labelledby="state-pension-compare">
      <h2 id="state-pension-compare" className="text-sm font-medium text-foreground">
        {t(k("compare.title"))}
      </h2>
      <p className="text-sm text-muted-foreground">{t(k("compare.intro"))}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <ScenarioCard
          id="state-pension-compare-entered"
          title={t(k("compare.yourDate"))}
          age={ageLabel(entered.ageInMonths)}
          scenario={entered}
          money={money}
        />
        <ScenarioCard
          id="state-pension-compare-alternative"
          title={t(k("compare.otherDate"))}
          age={ageLabel(alternative.ageInMonths)}
          scenario={alternative}
          money={money}
        />
      </div>
      <p className="text-sm text-foreground">{outcomeText}</p>
      {!sameDate && <p className="text-sm text-muted-foreground">{totalsText}</p>}
    </section>
  );
}

function ScenarioCard({
  id,
  title,
  age,
  scenario,
  money,
}: {
  id: string;
  title: string;
  age: string;
  scenario: StatePensionScenario;
  money: (cents: number) => string;
}) {
  const { t } = useTranslations();
  const horizonYears = String(PENSION_HORIZON_AGE_MONTHS / 12);

  return (
    <div className="rounded-md border border-border p-4">
      <p className="text-sm font-medium text-foreground">{title}</p>
      <p className="text-sm text-muted-foreground">{age}</p>
      <p className="mt-3 text-xs text-muted-foreground">{t(k("result.monthly"))}</p>
      <p id={id} className="mt-1 font-mono text-xl font-semibold leading-tight tracking-tight text-primary">
        {money(scenario.result.monthlyCents)}
      </p>
      <dl className="mt-3 space-y-1.5 border-t border-border pt-3 text-sm">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3">
          <dt className="text-ink-2">{t(k("compare.net"))}</dt>
          <dd className="ml-auto text-right font-mono font-medium text-foreground">
            {money(scenario.result.netPensionCents)}
          </dd>
        </div>
        <div className="flex flex-wrap items-baseline justify-between gap-x-3">
          <dt className="text-ink-2">{t(k("compare.cumulative"), { age: horizonYears })}</dt>
          <dd className="ml-auto text-right font-mono font-medium text-foreground">
            {money(scenario.cumulativeCents)}
          </dd>
        </div>
      </dl>
    </div>
  );
}
