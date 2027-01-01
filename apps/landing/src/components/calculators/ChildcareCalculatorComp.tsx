import { useEffect, useRef, useState } from "react";
import CalculatorInput from "./CalculatorInput";
import CalculatorLayout from "./CalculatorLayout";
import CalculatorResult from "./CalculatorResult";
import ResultSaveCard from "./ResultSaveCard";
import { DateField } from "@/components/ui/dateField";
import { SelectField } from "@/components/ui/selectField";
import {
  CHILDCARE_2026,
  childcareRmmgCents,
  childcareYear,
  CHILDCARE_COVERAGES,
  CHILDCARE_EXAMPLE,
  CHILDCARE_INPUT_LIMITS,
  CHILDCARE_PART_MONTHS,
  computeChildcare,
  type ChildcareCoverage,
  type ChildcareInput,
  type ChildcarePartMonth,
} from "@/lib/calculators/childcare";
import { getPageType, pushGtmEvent } from "@/lib/gtm";
import type { Lang } from "@/lib/i18nLocale";
import { formatMoney, formatMonthYear } from "@/lib/numberFormat";
import { ReactTranslationsProvider, useTranslations } from "@/lib/reactTranslations";

const k = (key: string) => `tools.childcare.${key}`;

export default function ChildcareCalculatorComp({ locale }: { locale: Lang }) {
  return (
    <ReactTranslationsProvider locale={locale}>
      <ChildcareCalculator />
    </ReactTranslationsProvider>
  );
}

function ChildcareCalculator() {
  const { t, locale } = useTranslations();
  const [input, setInput] = useState<ChildcareInput>(CHILDCARE_EXAMPLE);
  const used = useRef(false);
  const calculation = computeChildcare(input);
  const valid = calculation.ok;
  const errors = calculation.ok ? {} : calculation.errors;
  const result = calculation.ok ? calculation.result : null;

  useEffect(() => {
    if (input === CHILDCARE_EXAMPLE || !valid || used.current) return;
    used.current = true;
    // Metadata only: never the cost, the household or the result.
    pushGtmEvent({ event: "tool_used", tool: "childcare", page_type: getPageType() });
  }, [input, valid]);

  const money = (cents: number) => formatMoney(locale, cents / 100, { decimals: 2 });
  const monthYear = (year: number, month: number) =>
    formatMonthYear(locale, new Date(Date.UTC(year, month - 1, 1)));
  const update = <K extends keyof ChildcareInput>(key: K, value: ChildcareInput[K]) =>
    setInput((current) => ({ ...current, [key]: value }));
  const err = (field: keyof typeof errors, params?: Record<string, string>) =>
    errors[field] ? t(k(`errors.${errors[field]}`), params) : undefined;

  const year = childcareYear(input.startDate);
  const values = {
    year: String(year),
    limit: formatMoney(locale, CHILDCARE_INPUT_LIMITS.quote, { decimals: 0 }),
    incomeLimit: formatMoney(locale, CHILDCARE_INPUT_LIMITS.income, { decimals: 0 }),
    housingLimit: formatMoney(locale, CHILDCARE_INPUT_LIMITS.housing, { decimals: 0 }),
    people: String(CHILDCARE_INPUT_LIMITS.householdSize),
    stateValue: money(CHILDCARE_2026.stateValueCents),
    rmmg: formatMoney(locale, childcareRmmgCents(year) / 100, { decimals: 0 }),
    ageLimit: String(CHILDCARE_2026.ageLimitYears),
  };

  // The twelve months run from the start month, so the labels name that window, not a calendar year.
  const window = result
    ? { from: monthYear(result.from.year, result.from.month), to: monthYear(result.to.year, result.to.month) }
    : { from: monthYear(year, 1), to: monthYear(year, 12) };
  const resultValues = { ...values, ...window };

  return (
    <CalculatorLayout>
      <div className="space-y-5 rounded-card border border-border bg-background p-6">
        <CalculatorInput
          id="childcare-quote"
          label={t(k("fields.quote"))}
          value={input.quote}
          onChange={(value) => update("quote", value)}
          min={0}
          max={CHILDCARE_INPUT_LIMITS.quote}
          kind="amount"
          step={0.01}
          prefix="€"
          helpText={t(k("help.quote"))}
          error={err("quote", { max: values.limit })}
        />
        <SelectField<ChildcareCoverage>
          id="childcare-coverage"
          label={t(k("fields.coverage"))}
          value={input.coverage}
          options={CHILDCARE_COVERAGES.map((value) => ({ value, label: t(k(`coverageOptions.${value}`)) }))}
          onChange={(value) => update("coverage", value)}
          help={t(k("help.coverage"))}
        />
        <DateField
          id="childcare-birth"
          label={t(k("fields.birthDate"))}
          value={input.birthDate}
          onChange={(value) => update("birthDate", value)}
          help={t(k("help.birthDate"), values)}
          error={err("birthDate")}
        />
        <DateField
          id="childcare-start"
          label={t(k("fields.startDate"))}
          value={input.startDate}
          onChange={(value) => update("startDate", value)}
          help={t(k("help.startDate"), values)}
          error={err("startDate", values)}
        />
        <SelectField<ChildcarePartMonth>
          id="childcare-partMonth"
          label={t(k("fields.partMonth"))}
          value={input.partMonth}
          options={CHILDCARE_PART_MONTHS.map((value) => ({ value, label: t(k(`partMonthOptions.${value}`)) }))}
          onChange={(value) => update("partMonth", value)}
          help={t(k("help.partMonth"))}
        />
        <CalculatorInput
          id="childcare-income"
          label={t(k("fields.income"))}
          value={input.income}
          onChange={(value) => update("income", value)}
          min={0}
          max={CHILDCARE_INPUT_LIMITS.income}
          kind="amount"
          step={1}
          prefix="€"
          helpText={t(k("help.income"), values)}
          error={err("income", { max: values.incomeLimit })}
        />
        <CalculatorInput
          id="childcare-householdSize"
          label={t(k("fields.householdSize"))}
          value={input.householdSize}
          onChange={(value) => update("householdSize", value)}
          min={1}
          max={CHILDCARE_INPUT_LIMITS.householdSize}
          step={1}
          helpText={t(k("help.householdSize"), values)}
          error={err("householdSize", { max: values.people })}
        />
        <CalculatorInput
          id="childcare-housing"
          label={t(k("fields.housing"))}
          value={input.housing}
          onChange={(value) => update("housing", value)}
          min={0}
          max={CHILDCARE_INPUT_LIMITS.housing}
          kind="amount"
          step={1}
          prefix="€"
          helpText={t(k("help.housing"), values)}
          error={err("housing", { max: values.housingLimit })}
        />
      </div>
      <div className="space-y-5 rounded-card border border-border bg-background p-6 lg:sticky lg:top-24">
        <div aria-live="polite">
          {result ? (
            <CalculatorResult
              items={[
                { label: t(k("result.monthly")), value: money(result.monthlyCents), highlight: true, id: "childcare-monthly" },
                { label: t(k("result.support")), value: money(result.supportCents) },
                { label: t(k("result.yearTotal"), resultValues), value: money(result.totalCents), id: "childcare-total" },
                { label: t(k("result.yearAverage"), resultValues), value: money(result.averageCents) },
                {
                  label: t(k("result.escalao")),
                  value: t(k(`result.escaloes.${result.escalao}`)),
                  text: true,
                },
                { label: t(k("result.familyShare")), value: money(result.cfCents) },
              ]}
            />
          ) : (
            <p className="text-sm text-muted-foreground">{t(k("errors.summary"))}</p>
          )}
        </div>
        {result && (
          <>
            <div id="childcare-eligibility" className="rounded-md bg-muted p-3 text-sm text-muted-foreground">
              <p className="font-medium text-foreground">{t(k("result.eligibilityTitle"))}</p>
              <p className="mt-1">{t(k(`result.eligibility.${result.eligibility}`), values)}</p>
              {result.coverage === "none" && (
                <p className="mt-1" id="childcare-covered">
                  {t(k("result.inCoveredCreche"), {
                    ...values,
                    covered: money(result.coveredMonthlyCents),
                    quoted: money(result.quotedCents),
                  })}
                </p>
              )}
            </div>
            <div className="rounded-md bg-muted p-3 text-sm text-muted-foreground">
              <p className="font-medium text-foreground">{t(k("result.monthsTitle"), resultValues)}</p>
              <ul className="mt-1 space-y-0.5">
                {result.months.map((month) => (
                  <li
                    key={`${month.year}-${month.month}`}
                    id={`childcare-month-${month.month}`}
                    className="flex flex-wrap justify-between gap-x-4"
                  >
                    <span>{monthYear(month.year, month.month)}</span>
                    <span className="font-mono">{money(month.costCents)}</span>
                    {month.partial && result.partMonth === "proRata" && (
                      <span className="w-full text-xs">
                        {t(k("result.monthPartial"), {
                          days: String(month.attendedDays),
                          total: String(month.daysInMonth),
                        })}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
            <ResultSaveCard topic="budget" />
            <p className="rounded-md bg-muted p-3 text-sm text-muted-foreground">
              {t(k("result.assumptions"), {
                ...resultValues,
                rc: money(result.rcCents),
                income: money(result.incomeCents),
                deductible: money(result.deductibleCents),
                people: String(result.householdSize),
                ageLimitMonth: formatMonthYear(locale, new Date(`${result.ageLimitDate}T00:00:00Z`)),
              })}
            </p>
            <p className="text-sm text-muted-foreground">{t(k("result.coverage"), values)}</p>
          </>
        )}
      </div>
    </CalculatorLayout>
  );
}
