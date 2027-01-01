import { useEffect, useRef, useState } from "react";
import CalculatorInput from "./CalculatorInput";
import CalculatorLayout from "./CalculatorLayout";
import CalculatorResult from "./CalculatorResult";
import ResultSaveCard from "./ResultSaveCard";
import {
  HOUSEHOLDS,
  MAX_IAS_HUNDREDTHS,
  MIN_IAS_HUNDREDTHS,
  UNEMPLOYMENT_EXAMPLE,
  UNEMPLOYMENT_LIMITS,
  UNEMPLOYMENT_YEARS,
  computeUnemploymentBenefit,
  iasLimitCents,
  type Household,
  type UnemploymentBenefitInput,
  type UnemploymentYear,
} from "@/lib/calculators/unemploymentBenefit";
import type { AllowanceSchedule } from "@/lib/calculators/payroll";
import { getPageType, pushGtmEvent } from "@/lib/gtm";
import type { Lang } from "@/lib/i18nLocale";
import { formatMoney, numberFormatter } from "@/lib/numberFormat";
import { ReactTranslationsProvider, useTranslations } from "@/lib/reactTranslations";
import { SelectField } from "@/components/ui/selectField";

const k = (key: string) => `tools.unemploymentBenefit.${key}`;
const CHECKLIST = ["involuntary", "contributions", "registration", "ready", "deadline"] as const;

export default function UnemploymentBenefitCalculatorComp({ locale }: { locale: Lang }) {
  return (
    <ReactTranslationsProvider locale={locale}>
      <UnemploymentBenefitCalculator />
    </ReactTranslationsProvider>
  );
}

function UnemploymentBenefitCalculator() {
  const { t, locale } = useTranslations();
  const [input, setInput] = useState<UnemploymentBenefitInput>(UNEMPLOYMENT_EXAMPLE);
  const used = useRef(false);
  const calculation = computeUnemploymentBenefit(input);
  const valid = calculation.ok;
  const errors = calculation.ok ? {} : calculation.errors;
  const result = calculation.ok ? calculation.result : null;

  useEffect(() => {
    if (input === UNEMPLOYMENT_EXAMPLE || !valid || used.current) return;
    used.current = true;
    // Metadata only: never the pay, the age, the household or the result.
    pushGtmEvent({ event: "tool_used", tool: "unemployment_benefit", page_type: getPageType() });
  }, [input, valid]);

  const money = (cents: number) => formatMoney(locale, cents / 100, { decimals: 2 });
  const update = <K extends keyof UnemploymentBenefitInput>(key: K, value: UnemploymentBenefitInput[K]) =>
    setInput((current) => ({ ...current, [key]: value }));
  const err = (field: keyof typeof errors, params?: Record<string, string>) =>
    errors[field] ? t(k(`errors.${errors[field]}`), params) : undefined;
  const l = UNEMPLOYMENT_LIMITS;
  const maxCents = iasLimitCents(input.year, MAX_IAS_HUNDREDTHS);
  const limitValues = {
    ias: money(iasLimitCents(input.year, MIN_IAS_HUNDREDTHS)),
    max: money(maxCents),
    year: String(input.year),
  };
  // The increase comes after the limits, and the maximum is the only one that still holds it back.
  const increaseNote = result && result.monthlyCents >= maxCents ? "result.increaseCapped" : "result.increaseApplied";

  return (
    <CalculatorLayout>
      <div className="space-y-5 rounded-card border border-border bg-background p-6">
        <SelectField
          id="unemployment-year"
          label={t(k("fields.year"))}
          value={String(input.year)}
          options={UNEMPLOYMENT_YEARS.map((year) => ({ value: String(year), label: String(year) }))}
          onChange={(value) => update("year", Number(value) as UnemploymentYear)}
          help={t(k("help.year"))}
        />
        <CalculatorInput
          id="unemployment-gross"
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
        <SelectField<AllowanceSchedule>
          id="unemployment-allowances"
          label={t(k("fields.allowances"))}
          value={input.allowances}
          options={(["fourteen", "twelfths"] as const).map((value) => ({ value, label: t(k(`allowanceOptions.${value}`)) }))}
          onChange={(value) => update("allowances", value)}
          help={t(k("help.allowances"))}
        />
        <CalculatorInput
          id="unemployment-age"
          label={t(k("fields.age"))}
          value={input.age}
          onChange={(value) => update("age", value)}
          min={l.ageMin}
          max={l.ageMax}
          helpText={t(k("help.age"))}
          error={err("age", { min: String(l.ageMin), max: String(l.ageMax) })}
        />
        <CalculatorInput
          id="unemployment-months"
          label={t(k("fields.contributionMonths"))}
          value={input.contributionMonths}
          onChange={(value) => update("contributionMonths", value)}
          min={l.monthsMin}
          max={l.monthsMax}
          helpText={t(k("help.months"))}
          error={err("contributionMonths", { min: String(l.monthsMin), max: String(l.monthsMax) })}
        />
        <CalculatorInput
          id="unemployment-years20"
          label={t(k("fields.years20"))}
          value={input.years20}
          onChange={(value) => update("years20", value)}
          min={0}
          max={l.years20Max}
          helpText={t(k("help.years20"))}
          error={err("years20", { min: "0", max: String(l.years20Max) })}
        />
        <SelectField<Household>
          id="unemployment-household"
          label={t(k("fields.household"))}
          value={input.household}
          options={HOUSEHOLDS.map((value) => ({ value, label: t(k(`households.${value}`)) }))}
          onChange={(value) => update("household", value)}
          help={t(k("help.household"))}
        />
        <CalculatorInput
          id="unemployment-dependants"
          label={t(k("fields.dependants"))}
          value={input.dependants}
          onChange={(value) => update("dependants", value)}
          min={0}
          max={l.dependants}
          error={err("dependants", { min: "0", max: String(l.dependants) })}
        />
      </div>
      <div className="space-y-5 rounded-card border border-border bg-background p-6 lg:sticky lg:top-24">
        <div id="unemployment-result" aria-live="polite">
          {result ? (
            <CalculatorResult
              items={[
                { label: t(k("result.monthly")), value: money(result.monthlyCents), highlight: true },
                { label: t(k("result.daily")), value: money(result.dailyCents) },
                {
                  label: t(k("result.duration")),
                  value: t(k("result.durationValue"), {
                    days: String(result.duration.totalDays),
                    months: numberFormatter(locale, { maximumFractionDigits: 1 }).format(result.duration.totalDays / 30),
                  }),
                  text: true,
                },
                {
                  label: t(k("result.durationParts")),
                  value: t(k("result.durationPartsValue"), {
                    base: String(result.duration.baseDays), extra: String(result.duration.extraDays),
                  }),
                  text: true,
                },
                { label: t(k("result.total")), value: money(result.totalCents) },
                { label: t(k("result.netBefore")), value: money(result.netReferenceMonthlyCents) },
                { label: t(k("result.drop")), value: `−${money(result.monthlyDropCents)}` },
              ]}
            />
          ) : (
            <p className="text-sm text-muted-foreground">{t(k("errors.summary"))}</p>
          )}
        </div>
        {result && (
          <>
            <ResultSaveCard topic="budget" />
            <div className="space-y-2 rounded-md bg-muted p-3 text-sm text-muted-foreground">
              <p>
                {t(k(`result.limit.${result.limit}`), limitValues)}
                {result.childrenIncrease ? ` ${t(k(increaseNote), limitValues)}` : ""}
              </p>
              <p>{t(k("result.estimate"))}</p>
            </div>
          </>
        )}
        <div className="border-t border-border pt-4">
          <h3 className="text-sm font-semibold text-foreground">{t(k("checklist.title"))}</h3>
          <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm text-muted-foreground">
            {CHECKLIST.map((key) => <li key={key}>{t(k(`checklist.${key}`))}</li>)}
          </ul>
          <p className="mt-2 text-sm text-muted-foreground">{t(k("checklist.note"))}</p>
        </div>
      </div>
    </CalculatorLayout>
  );
}
