import { memo, useCallback, useMemo, useState } from "react";
import { useTranslations } from "@/lib/reactTranslations";
import { toIntlLocale } from "@/lib/numberFormat";
import type { Lang } from "@/lib/routes";
import { toLocalizedPath } from "@/lib/routes";
import { resolveLearnGuide } from "@/lib/relatedContentTools";
import {
  computeFreelancerBudget,
  FREELANCER_ACTIVITIES,
  FREELANCER_BUDGET_EXAMPLE,
  FREELANCER_BUDGET_SOURCES,
  FREELANCER_BUDGET_YEARS,
  FREELANCER_MAX_MONTHLY,
  FREELANCER_WITHHOLDINGS,
  freelancerYearSources,
  spreadQuarterly,
  type FreelancerBudgetParams,
} from "@/lib/calculators/freelancerBudget";
import type { HouseholdBudgetParams } from "@/lib/calculators/householdBudget";
import { Button } from "@/components/ui/button";
import { CheckboxField } from "@/components/ui/checkbox";
import { Field } from "@/components/ui/field";
import { RadioGroup } from "@/components/ui/radioGroup";
import CalculatorResult from "./CalculatorResult";
import NumericInput from "./NumericInput";

type Props = {
  onUseMonth: (budget: HouseholdBudgetParams) => void;
  onEdit: () => void;
};

const EXAMPLE_QUARTER = FREELANCER_BUDGET_EXAMPLE.previousQuarter;
const k = (key: string) => `tools.householdBudget.freelancer.${key}`;

type Month = ReturnType<typeof computeFreelancerBudget>["months"][number];
type Formats = { money: (value: number) => string; short: readonly string[]; long: readonly string[] };

/** One money format and the month names per locale, built once rather than on every render. */
function useFormats(locale: Lang): Formats {
  return useMemo(() => {
    const intl = toIntlLocale(locale);
    const number = new Intl.NumberFormat(intl, { style: "currency", currency: "EUR", minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const names = (month: "short" | "long") => {
      const format = new Intl.DateTimeFormat(intl, { month, timeZone: "UTC" });
      return Array.from({ length: 12 }, (_, index) => format.format(new Date(Date.UTC(2027, index, 1))));
    };
    return { money: (value: number) => number.format(value), short: names("short"), long: names("long") };
  }, [locale]);
}

function FreelancerBudgetPlanner({ onUseMonth, onEdit }: Props) {
  const { t, locale } = useTranslations();
  const [params, setParams] = useState<FreelancerBudgetParams>({ ...FREELANCER_BUDGET_EXAMPLE });
  const [quarterly, setQuarterly] = useState(EXAMPLE_QUARTER);
  const [loaded, setLoaded] = useState<number | null>(null);
  const result = useMemo(() => computeFreelancerBudget(params), [params]);
  const { year } = result;
  const formats = useFormats(locale);
  const { money } = formats;
  const monthName = (month: number, style: "short" | "long") => formats[style][month - 1];
  const guide = resolveLearnGuide("freelancerBudget", locale);

  const change = (patch: Partial<FreelancerBudgetParams>) => {
    onEdit();
    setLoaded(null);
    setParams((previous) => ({ ...previous, ...patch }));
  };
  const setReceipt = (index: number, value: number) => {
    onEdit();
    setLoaded(null);
    setParams((previous) => ({ ...previous, receipts: previous.receipts.map((amount, month) => (month === index ? value : amount)) }));
  };
  const useMonth = useCallback((row: Month) => { onEdit(); onUseMonth(row.budget); setLoaded(row.month); }, [onEdit, onUseMonth]);
  const amountInput = (id: string, value: number, onChange: (value: number) => void, max = FREELANCER_MAX_MONTHLY) => (
    <NumericInput id={id} value={value} min={0} max={max} kind="amount" step={10} prefix="€" onChange={onChange} />
  );

  return (
    <section id="freelancer-budget" aria-labelledby="freelancer-heading" className="scroll-mt-24 space-y-6 rounded-card border border-border p-4 sm:p-6">
      <div className="space-y-2">
        <h2 id="freelancer-heading" className="text-xl font-semibold text-foreground">{t(k("heading"))}</h2>
        <p className="text-sm text-muted-foreground">{t(k("intro"), { year })}</p>
        <button type="button" className="text-sm font-medium text-primary underline underline-offset-4"
          onClick={() => { onEdit(); setParams({ ...FREELANCER_BUDGET_EXAMPLE }); setQuarterly(EXAMPLE_QUARTER); setLoaded(null); }}>
          {t(k("reset"))}
        </button>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        <div aria-live="polite" className="lg:order-2 lg:col-span-5">
          <CalculatorResult items={[
            { label: t(k("setAside")), value: money(result.setAside), highlight: true, id: "freelancer-setAside" },
            { label: t(k("socialSecurityYear"), { year }), value: money(result.socialSecurity), id: "freelancer-socialSecurity" },
            { label: t(k("irsYear"), { year }), value: money(result.irs), id: "freelancer-irs" },
            // One line on the next year's assessment, once clients withhold: the refund, or what is left.
            ...(result.withholding === "none" ? [] : [{
              label: t(k(result.settlement >= 0 ? "refund" : "toPay"), { year: year + 1 }),
              value: money(Math.abs(result.settlement)),
              id: "freelancer-settlement",
            }]),
            { label: t(k("openingBuffer")), value: money(result.openingBuffer), id: "freelancer-openingBuffer" },
            { label: t(k("yearBalance"), { year }), value: money(result.balance), id: "freelancer-balance" },
          ]} />
        </div>

        <div className="space-y-5 lg:order-1 lg:col-span-7">
          <RadioGroup name="freelancer-year" legend={t(k("year"))} variant="segmented" value={String(year)}
            options={FREELANCER_BUDGET_YEARS.map((value) => ({ value: String(value), label: String(value) }))}
            onChange={(value) => change({ year: FREELANCER_BUDGET_YEARS.find((option) => String(option) === value) ?? year })} />
          <div className="flex flex-wrap items-end gap-3">
            <Field id="freelancer-quarterly" label={t(k("quarterly"))} className="w-56">
              {amountInput("freelancer-quarterly", quarterly, setQuarterly, FREELANCER_MAX_MONTHLY * 3)}
            </Field>
            <Button type="button" variant="secondary"
              onClick={() => change({ receipts: spreadQuarterly(quarterly), previousQuarter: quarterly })}>
              {t(k("fill"))}
            </Button>
          </div>

          <fieldset className="space-y-3">
            <legend className="mb-1.5 text-sm font-medium text-foreground">{t(k("receiptsLegend"))}</legend>
            <Field id="freelancer-previousQuarter" label={t(k("previousQuarter"), { year: year - 1 })} className="w-56">
              {amountInput("freelancer-previousQuarter", params.previousQuarter, (value) => change({ previousQuarter: value }), FREELANCER_MAX_MONTHLY * 3)}
            </Field>
            <div className="grid grid-cols-3 gap-3">
              {params.receipts.map((amount, index) => (
                <Field key={index} id={`freelancer-month-${index + 1}`} label={monthName(index + 1, "short")}>
                  {amountInput(`freelancer-month-${index + 1}`, amount, (value) => setReceipt(index, value))}
                </Field>
              ))}
            </div>
          </fieldset>

          <Field id="freelancer-expenses" label={t(k("expenses"))} className="w-56">
            {amountInput("freelancer-expenses", params.expenses, (value) => change({ expenses: value }))}
          </Field>
          <RadioGroup name="freelancer-activity" legend={t(k("activity"))} variant="segmented" value={params.activity}
            options={FREELANCER_ACTIVITIES.map((value) => ({ value, label: t(k(`activities.${value}`)) }))}
            onChange={(activity) => change({ activity })} />
          <RadioGroup name="freelancer-withholding" legend={t(k("withholding"))} variant="segmented" value={result.withholding}
            options={FREELANCER_WITHHOLDINGS.map((value) => ({ value, label: t(k(`withholdings.${value}`)) }))}
            onChange={(withholding) => change({ withholding })} />
          {year === 2027 && result.withholding === "full" && (
            <p id="freelancer-withholding-note" className="text-sm text-muted-foreground">{t(k("withholdingNote"))}</p>
          )}
          <CheckboxField id="freelancer-exempt" label={t(k("exempt"))} checked={params.exempt}
            onChange={(exempt) => change({ exempt })} />
        </div>
      </div>

      <MonthTable year={year} months={result.months} formats={formats} onUse={useMonth} />
      <p role="status" className="text-sm text-muted-foreground">{loaded === null ? "" : t(k("loaded"), { month: monthName(loaded, "long") })}</p>

      <div className="space-y-2 text-sm text-muted-foreground">
        <p>
          {t(k("estimate"), { year })}
          {guide && <>{" "}<a className="font-medium text-primary underline" href={guide.href}>{t(k("guideLink"))}</a></>}
        </p>
        <p>{t(k("sources"))}{" "}
          <a className="text-primary underline" href={FREELANCER_BUDGET_SOURCES.socialSecurity}>{t(k("socialSecuritySource"))}</a>{" · "}
          <a className="text-primary underline" href={FREELANCER_BUDGET_SOURCES.coefficients}>{t(k("coefficientsSource"))}</a>{" · "}
          <a className="text-primary underline" href={FREELANCER_BUDGET_SOURCES.brackets}>{t(k("bracketsSource"))}</a>{" · "}
          <a className="text-primary underline" href={FREELANCER_BUDGET_SOURCES.withholding}>{t(k("withholdingSource"))}</a>
          {freelancerYearSources(year).map(({ act, url }) => (
            <span key={url}>{" · "}<a className="text-primary underline" href={url}>{act}</a></span>
          ))}
        </p>
        <p><a className="font-medium text-primary underline" href={toLocalizedPath("toolRecibosVerdes", locale)}>{t(k("recibosLink"))}</a></p>
      </div>
    </section>
  );
}

// Memoized: the planner re-renders on every keystroke, but the twelve rows change only when the
// figures do (a quarterly figure being typed, before "Fill", leaves them alone).
const MonthTable = memo(function MonthTable({ year, months, formats, onUse }: {
  year: number;
  months: readonly Month[];
  formats: Formats;
  onUse: (row: Month) => void;
}) {
  const { t } = useTranslations();
  const { money } = formats;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <caption className="mb-3 text-left font-semibold">{t(k("tableCaption"), { year })}</caption>
        <thead><tr className="border-b border-border text-left">
          {["monthLabel", "receipts", "socialSecurity", "irs", "expensesColumn", "balance", "cumulative", "useHeading"].map((key) => (
            <th key={key} scope="col" className="px-2 py-2 font-medium">{t(k(key))}</th>
          ))}
        </tr></thead>
        <tbody>{months.map((row) => (
          <tr key={row.month} id={`freelancer-row-${row.month}`} className="border-b border-border-2">
            <th scope="row" className="whitespace-nowrap px-2 py-3 text-left font-normal">{formats.short[row.month - 1]}</th>
            {[row.receipts, row.socialSecurity, row.irs, row.expenses, row.balance, row.cumulative].map((value, index) => (
              <td key={index} className={`whitespace-nowrap px-2 py-3 text-right font-mono${index === 5 && value < 0 ? " text-destructive-text" : ""}`}>{money(value)}</td>
            ))}
            <td className="px-2 py-3"><button type="button" className="whitespace-nowrap text-primary underline underline-offset-4"
              aria-label={t(k("useMonth"), { month: formats.long[row.month - 1] })}
              onClick={() => onUse(row)}>
              {t(k("use"))}
            </button></td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
});

// Memoized: the household budget re-renders on every keystroke in its own rows.
export default memo(FreelancerBudgetPlanner);
