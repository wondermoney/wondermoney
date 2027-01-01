import { memo, useState } from "react";
import { useTranslations } from "@/lib/reactTranslations";
import { formatMoney } from "@/lib/numberFormat";
import { toLocalizedPath } from "@/lib/routes";
import { appSignupUrl } from "@/lib/appLinks";
import { BABY_BUDGET_ALLOWANCE, BABY_BUDGET_EXAMPLE, BABY_BUDGET_REVIEWED, computeBabyBudget, type BabyBudgetParams } from "@/lib/calculators/babyBudget";
import { BUDGET_MAX_AMOUNT, type HouseholdBudgetParams } from "@/lib/calculators/householdBudget";
import { PARENTAL_LEAVE_SOURCES } from "@/lib/calculators/parentalLeave";
import { FAMILY_ALLOWANCE_SOURCES } from "@/lib/calculators/familyAllowance";
import { CHILDCARE_2026 } from "@/lib/calculators/childcare";
import { Field } from "@/components/ui/field";
import { SelectField } from "@/components/ui/selectField";
import NumericInput from "./NumericInput";

type Props = {
  onUseMonth: (budget: HouseholdBudgetParams) => void;
  onEdit: () => void;
};

function BabyBudgetPlanner({ onUseMonth, onEdit }: Props) {
  const { t, locale } = useTranslations();
  const k = (key: string) => `tools.householdBudget.baby.${key}`;
  const [params, setParams] = useState<BabyBudgetParams>({ ...BABY_BUDGET_EXAMPLE });
  const [loaded, setLoaded] = useState<number | null>(null);
  const result = computeBabyBudget(params);
  const money = (value: number) => formatMoney(locale, value, { decimals: 2 });
  const update = (key: keyof BabyBudgetParams, value: number) => {
    onEdit();
    setLoaded(null);
    setParams((previous) => ({ ...previous, [key]: value }));
  };
  const amount = (key: keyof BabyBudgetParams) => (
    <Field key={key} id={`baby-${key}`} label={t(k(key))}>
      <NumericInput id={`baby-${key}`} value={params[key]} min={0} max={BUDGET_MAX_AMOUNT}
        kind="amount"
        step={10} prefix="€" onChange={(value) => update(key, value)} />
    </Field>
  );
  const monthChoice = (key: keyof BabyBudgetParams, first: number, last: number) => (
    <SelectField id={`baby-${key}`} label={t(k(key))} value={String(params[key])}
      onChange={(value) => update(key, Number(value))}
      options={Array.from({ length: last - first + 1 }, (_, index) => {
        const value = index + first;
        return { value: String(value), label: value === 13 ? t(k("outsideYear")) :
          key === "leaveMonths" ? String(value) : t(k("month"), { month: value }) };
      })} />
  );
  const summary = [
    ["yearIncome", result.income], ["yearExpenses", result.expenses],
    ["yearBalance", result.balance], ["babyCosts", result.babyCosts],
    ["yearAllowance", result.allowance], ["openingBuffer", result.openingBuffer],
  ] as const;

  return (
    <section id="baby-budget" aria-labelledby="baby-heading" className="scroll-mt-24 space-y-6 rounded-card border border-border p-4 sm:p-6">
      <div className="space-y-2">
        <h2 id="baby-heading" className="text-xl font-semibold text-foreground">{t(k("heading"))}</h2>
        <p className="text-sm text-muted-foreground">{t(k("intro"))}</p>
        <p className="text-sm text-muted-foreground">{t(k("example"), { amount: money(BABY_BUDGET_EXAMPLE.allowance) })}</p>
        <button type="button" className="text-sm font-medium text-primary underline underline-offset-4"
          onClick={() => { onEdit(); setParams({ ...BABY_BUDGET_EXAMPLE }); setLoaded(null); }}>
          {t(k("reset"))}
        </button>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="space-y-4">
          <h3 className="font-semibold">{t(k("incomeHeading"))}</h3>
          <div className="grid gap-4 sm:grid-cols-2">
            {amount("regularIncome")}{amount("leaveIncome")}
            {monthChoice("leaveMonths", 0, 12)}{amount("householdExpenses")}
            {amount("allowance")}{monthChoice("allowanceStart", 2, 13)}
          </div>
          <p className="text-xs text-muted-foreground">{t(k("incomeHelp"))}</p>
        </div>
        <div className="space-y-4">
          <h3 className="font-semibold">{t(k("costHeading"))}</h3>
          <div className="grid gap-4 sm:grid-cols-2">
            {amount("equipment")}{amount("sleep")}{amount("carSeat")}
            {monthChoice("purchaseMonth", 1, 12)}{amount("recurring")}
            {amount("childcare")}{monthChoice("childcareStart", 1, 13)}
          </div>
          <p className="text-xs text-muted-foreground">{t(k("costHelp"))}</p>
        </div>
      </div>

      <div aria-live="polite" className="border-y border-border py-5">
        <dl className="grid grid-cols-2 gap-5 lg:grid-cols-3">
          {summary.map(([key, value]) => (
            <div key={key}>
              <dt className="text-sm text-muted-foreground">{t(k(key))}</dt>
              <dd id={`baby-${key}`} className="mt-1 font-mono text-lg font-semibold text-foreground">{money(value)}</dd>
            </div>
          ))}
        </dl>
      </div>
      <p className="text-sm text-muted-foreground">{t(k("bufferHelp"))}</p>

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <caption className="mb-3 text-left font-semibold">{t(k("tableCaption"))}</caption>
          <thead><tr className="border-b border-border text-left">
            {["monthLabel", "income", "allowance", "householdExpenses", "recurring", "purchases", "childcare", "expenses", "balance", "cumulative", "useHeading"].map((key) => (
              <th key={key} scope="col" className="px-2 py-2 font-medium">{t(k(key))}</th>
            ))}
          </tr></thead>
          <tbody>{result.months.map((row) => (
            <tr key={row.month} id={`baby-month-${row.month}`} className="border-b border-border-2">
              <th scope="row" className="whitespace-nowrap px-2 py-3 text-left font-normal">{t(k("month"), { month: row.month })}</th>
              {[row.income, row.allowance, row.household, row.recurring, row.purchases, row.childcare, row.expenses, row.balance, row.cumulative].map((value, index) => (
                <td key={index} className="whitespace-nowrap px-2 py-3 text-right font-mono">{money(value)}</td>
              ))}
              <td className="px-2 py-3"><button type="button" className="whitespace-nowrap text-primary underline underline-offset-4"
                aria-label={t(k("useMonth"), { month: row.month })}
                onClick={() => { onEdit(); onUseMonth(row.budget); setLoaded(row.month); }}>
                {t(k("use"))}
              </button></td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      <p role="status" className="text-sm text-muted-foreground">{loaded === null ? t(k("useHelp")) : t(k("loaded"), { month: loaded })}</p>
      <div className="space-y-2 text-sm text-muted-foreground">
        <p>{t(k("scope"))}</p>
        <p>{t(k("sources"), { date: BABY_BUDGET_REVIEWED, allowanceDate: BABY_BUDGET_ALLOWANCE.reviewed })}{" "}
          <a className="text-primary underline" href={PARENTAL_LEAVE_SOURCES.citizenGuide}>{t(k("leaveSource"))}</a>{" · "}
          <a className="text-primary underline" href={FAMILY_ALLOWANCE_SOURCES.amounts2027}>{t(k("allowanceSource"))}</a>{" · "}
          <a className="text-primary underline" href={FAMILY_ALLOWANCE_SOURCES.guide}>{t(k("timingSource"))}</a>{" · "}
          <a className="text-primary underline" href={CHILDCARE_2026.gratuitudeSourceUrl}>{t(k("childcareSource"))}</a>
        </p>
        <nav aria-label={t(k("estimates"))} className="flex flex-wrap gap-x-4 gap-y-2">
          <a className="text-primary underline" href={toLocalizedPath("toolParentalLeave", locale)}>{t(k("leaveLink"))}</a>
          <a className="text-primary underline" href={toLocalizedPath("toolFamilyAllowance", locale)}>{t(k("allowanceLink"))}</a>
          <a className="text-primary underline" href={toLocalizedPath("toolChildcare", locale)}>{t(k("childcareLink"))}</a>
        </nav>
        <p>{t(k("nextBody"))}{" "}<a className="font-medium text-primary underline" href={appSignupUrl(locale)}>{t(k("nextLink"))}</a></p>
      </div>
    </section>
  );
}

// Memoized: the household budget re-renders on every keystroke in its own rows.
export default memo(BabyBudgetPlanner);
