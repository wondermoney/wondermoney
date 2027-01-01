import { useEffect, useMemo, useRef, useState } from "react";
import { CheckboxField } from "@/components/ui/checkbox";
import { ToggleGroup } from "@/components/ui/toggleGroup";
import {
  CATEGORY_B_ACTIVITIES,
  CATEGORY_B_COEFFICIENTS_BP,
  CATEGORY_B_INCOME_YEARS,
  CATEGORY_B_MAX_AMOUNT,
  CATEGORY_B_REGIME_EXAMPLE,
  CATEGORY_B_RULES,
  CATEGORY_B_YEARS,
  computeCategoryBRegime,
  type CategoryBRegimeBreakdown,
  type CategoryBRegimeField,
  type CategoryBRegimeInput,
  type CategoryBRegimeResult,
} from "@/lib/calculators/categoryBRegime";
import { getPageType, pushGtmEvent } from "@/lib/gtm";
import type { Lang } from "@/lib/i18nLocale";
import { formatMoney, formatNumber } from "@/lib/numberFormat";
import { ReactTranslationsProvider, useTranslations } from "@/lib/reactTranslations";
import CalculatorInput from "./CalculatorInput";
import CalculatorLayout from "./CalculatorLayout";
import ResultSaveCard from "./ResultSaveCard";

const k = (key: string) => `tools.categoryBRegime.${key}`;

export default function CategoryBRegimeCalculatorComp({ locale }: { locale: Lang }) {
  return (
    <ReactTranslationsProvider locale={locale}>
      <CategoryBRegimeCalculator />
    </ReactTranslationsProvider>
  );
}

const REGIMES = ["simplified", "organised"] as const;
type Row = { key: string; values: Record<(typeof REGIMES)[number], string>; total?: boolean };

function CategoryBRegimeCalculator() {
  const { t, locale } = useTranslations();
  const [input, setInput] = useState<CategoryBRegimeInput>(CATEGORY_B_REGIME_EXAMPLE);
  const used = useRef(false);
  const outcome = useMemo(() => computeCategoryBRegime(input), [input]);
  const result = outcome.ok ? outcome.result : null;
  const errors: Partial<Record<CategoryBRegimeField, string>> = outcome.ok ? {} : outcome.errors;

  useEffect(() => {
    if (input === CATEGORY_B_REGIME_EXAMPLE || !result || used.current) return;
    used.current = true;
    // Metadata only: no revenue, expenses, fee or verdict leave the calculator.
    pushGtmEvent({ event: "tool_used", tool: "category_b_regime", page_type: getPageType() });
  }, [input, result]);

  const update = <Key extends keyof CategoryBRegimeInput>(key: Key, value: CategoryBRegimeInput[Key]) =>
    setInput((current) => ({ ...current, [key]: value }));
  const euro = (cents: number, decimals = 2) => formatMoney(locale, cents / 100, { decimals });
  const errorFor = (field: CategoryBRegimeField) =>
    errors[field] ? t(k(`errors.${errors[field]}`), { max: euro(CATEGORY_B_MAX_AMOUNT * 100, 0) }) : undefined;
  const coefficient = (bp: number) => formatNumber(locale, bp / 10_000, bp % 100 === 0 ? 2 : bp % 10 === 0 ? 3 : 4);

  return (
    <CalculatorLayout>
      <div className="space-y-5 rounded-card border border-border bg-background p-6">
        <div className="space-y-2">
          <p id="categoryB-incomeYear-label" className="text-sm font-medium text-foreground">{t(k("fields.incomeYear"))}</p>
          <ToggleGroup
            ariaLabelledBy="categoryB-incomeYear-label"
            value={input.incomeYear}
            onChange={(incomeYear) => update("incomeYear", incomeYear)}
            options={CATEGORY_B_INCOME_YEARS.map((year) => ({ value: year, label: String(year) }))}
          />
        </div>
        <CalculatorInput
          id="categoryB-revenue"
          label={t(k("fields.revenue"))}
          value={input.revenue}
          onChange={(value) => update("revenue", value)}
          min={0}
          max={CATEGORY_B_MAX_AMOUNT}
          kind="amount"
          step={500}
          prefix="€"
          error={errorFor("revenue")}
        />
        <div className="space-y-2">
          <p id="categoryB-activity-label" className="text-sm font-medium text-foreground">{t(k("fields.activity"))}</p>
          <ToggleGroup
            ariaLabelledBy="categoryB-activity-label"
            value={input.activity}
            onChange={(activity) => update("activity", activity)}
            options={CATEGORY_B_ACTIVITIES.map((activity) => ({
              value: activity,
              label: t(k(`activities.${activity}`), { coefficient: coefficient(CATEGORY_B_COEFFICIENTS_BP[activity]) }),
            }))}
          />
        </div>
        <CalculatorInput
          id="categoryB-expenses"
          label={t(k("fields.expenses"))}
          value={input.expenses}
          onChange={(value) => update("expenses", value)}
          min={0}
          max={CATEGORY_B_MAX_AMOUNT}
          kind="amount"
          step={100}
          prefix="€"
          error={errorFor("expenses")}
        />
        <div className="space-y-2">
          <p id="categoryB-year-label" className="text-sm font-medium text-foreground">{t(k("fields.year"))}</p>
          <ToggleGroup
            ariaLabelledBy="categoryB-year-label"
            value={input.year}
            onChange={(year) => update("year", year)}
            options={CATEGORY_B_YEARS.map((year) => ({ value: year, label: t(k(`years.${year}`)) }))}
          />
        </div>
        {input.year !== "later" && (
          <CheckboxField
            id="categoryB-otherIncome"
            label={t(k("fields.otherIncome"))}
            checked={input.otherIncome}
            onChange={(checked) => update("otherIncome", checked)}
          />
        )}
        <CalculatorInput
          id="categoryB-accountant"
          label={t(k("fields.accountant"))}
          value={input.accountant}
          onChange={(value) => update("accountant", value)}
          min={0}
          max={CATEGORY_B_MAX_AMOUNT}
          kind="amount"
          step={50}
          prefix="€"
          error={errorFor("accountant")}
        />
      </div>

      <div className="min-w-0 space-y-5 rounded-card border border-border bg-background p-4 sm:p-6 lg:sticky lg:top-24">
        {result
          ? <RegimeResult result={result} euro={euro} coefficient={coefficient} input={input} />
          : <p role="alert" className="text-sm text-muted-foreground">{t(k("errors.summary"))}</p>}
        <p className="sr-only" aria-live="polite" aria-atomic="true">
          {result
            ? `${t(k(`result.verdict.${result.verdict}`))}${result.verdict === "same" ? "" : `: ${euro(result.differenceCents)}`}`
            : ""}
        </p>
        {result && <ResultSaveCard />}
      </div>
    </CalculatorLayout>
  );
}

function RegimeResult({ result, input, euro, coefficient }: {
  result: CategoryBRegimeResult;
  input: CategoryBRegimeInput;
  euro: (cents: number, decimals?: number) => string;
  coefficient: (bp: number) => string;
}) {
  const { t } = useTranslations();
  const none = t(k("result.none"));
  const both = (pick: (regime: CategoryBRegimeBreakdown) => number) => ({
    simplified: euro(pick(result.simplified)),
    organised: euro(pick(result.organised)),
  });
  const rows: Row[] = [
    { key: "taxable", values: both((regime) => regime.taxableCents) },
    { key: "addBack", values: { simplified: euro(result.simplified.addBackCents), organised: none } },
    { key: "irs", values: both((regime) => regime.irsCents) },
    { key: "socialSecurity", values: both((regime) => regime.socialSecurityCents) },
    { key: "accountant", values: { simplified: none, organised: euro(result.organised.accountantCents) } },
    { key: "total", values: both((regime) => regime.totalCents), total: true },
  ];
  const breakEven = result.breakEvenExpensesCents;
  const notes = [
    ...(result.accountantEntered ? [] : [t(k("result.notes.noAccountant"))]),
    ...(result.startCutApplies ? [t(k("result.notes.startCut"), {
      coefficient: coefficient(result.coefficientBp),
      base: coefficient(CATEGORY_B_COEFFICIENTS_BP[input.activity]),
    })] : []),
    ...(result.contributionsDeferred ? [t(k("result.notes.firstYear"))] : []),
    ...(result.aboveSimplifiedLimit ? [t(k("result.notes.aboveLimit"), { limit: euro(CATEGORY_B_RULES[input.incomeYear].simplifiedLimitCents, 0) })] : []),
  ];

  return (
    <>
      <div>
        <h2 id="categoryB-verdict" className="text-xl font-semibold text-foreground">
          {t(k(`result.verdict.${result.verdict}`))}
        </h2>
        {result.verdict !== "same" && (
          <p className="mt-1 flex flex-wrap items-baseline gap-x-2">
            <span id="categoryB-difference" className="font-mono text-2xl font-semibold leading-tight tracking-tight text-primary sm:text-3xl">
              {euro(result.differenceCents)}
            </span>
            <span className="text-sm text-muted-foreground">{t(k("result.perYear"))}</span>
          </p>
        )}
      </div>
      {notes.length > 0 && (
        <ul className="space-y-1 text-sm text-muted-foreground">
          {notes.map((note) => <li key={note}>{note}</li>)}
        </ul>
      )}
      {/* On a phone each row's label takes its own line, so both amounts fit in any language. The
          roles keep it a table for a screen reader once its parts are no longer laid out as one. */}
      <div className="overflow-x-auto">
        <table role="table" className="w-full text-sm max-sm:block">
          <caption className="sr-only">{t(k("result.caption"))}</caption>
          <thead role="rowgroup" className="max-sm:block">
            <tr role="row" className="border-b border-border max-sm:grid max-sm:grid-cols-2">
              <td className="max-sm:hidden" />
              {REGIMES.map((regime) => (
                <th key={regime} scope="col" role="columnheader" className="pb-3 pl-2 text-right font-medium">{t(k(`result.${regime}`))}</th>
              ))}
            </tr>
          </thead>
          <tbody role="rowgroup" className="max-sm:block">
            {rows.map((row) => (
              <tr
                key={row.key}
                role="row"
                className={`max-sm:grid max-sm:grid-cols-2 ${row.total ? "border-t-2 border-input" : "border-t border-border"}`}
              >
                <th scope="row" role="rowheader" className="py-3 text-left font-normal max-sm:col-span-2 max-sm:pb-1">{t(k(`result.rows.${row.key}`))}</th>
                {REGIMES.map((regime) => (
                  <td
                    key={regime}
                    role="cell"
                    id={`categoryB-${regime}-${row.key}`}
                    className={`py-3 pl-2 text-right font-mono max-sm:pt-0 tabular-nums ${row.total ? "font-semibold text-foreground" : ""}`}
                  >
                    {row.values[regime]}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p id="categoryB-break-even" className="border-t border-border pt-4 text-sm text-foreground">
        {breakEven === null
          ? t(k("result.breakEven.never"))
          : breakEven === 0
            ? t(k("result.breakEven.always"))
            : t(k("result.breakEven.from"), { amount: euro(breakEven) })}
      </p>
    </>
  );
}
