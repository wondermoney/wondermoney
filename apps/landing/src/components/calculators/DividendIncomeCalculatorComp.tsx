import { useRef, useState } from "react";
import { Select } from "@/components/ui/select";
import {
  computeDividendIncome,
  DIVIDEND_INCOME_EXAMPLE,
  DIVIDEND_INCOME_MAX_AMOUNT,
  type DividendIncomeField,
  type DividendIncomeInput,
} from "@/lib/calculators/dividendIncome";
import { roundAmount } from "@/lib/calculators/numericInput";
import { getPageType, pushGtmEvent } from "@/lib/gtm";
import { formatMoney } from "@/lib/numberFormat";
import { ReactTranslationsProvider, useTranslations } from "@/lib/reactTranslations";
import type { Lang } from "@/lib/routes";
import CalculatorInput from "./CalculatorInput";
import CalculatorLayout from "./CalculatorLayout";
import CalculatorResult from "./CalculatorResult";
import ResultSaveCard from "./ResultSaveCard";

export default function DividendIncomeCalculatorComp({ locale }: { locale: Lang }) {
  return (
    <ReactTranslationsProvider locale={locale}>
      <DividendIncomeContent />
    </ReactTranslationsProvider>
  );
}

function DividendIncomeContent() {
  const { t, locale } = useTranslations();
  const copy = (key: string) => t(`tools.dividendIncome.${key}`);
  const [input, setInput] = useState<DividendIncomeInput>(DIVIDEND_INCOME_EXAMPLE);
  const calculation = computeDividendIncome(input);
  const usageSent = useRef(false);
  const edit = (next: DividendIncomeInput) => {
    setInput(next);
    if (!usageSent.current && computeDividendIncome(next).ok) {
      usageSent.current = true;
      pushGtmEvent({ event: "tool_used", tool: "dividend_income", page_type: getPageType() });
    }
  };
  const money = (value: number) => formatMoney(locale, value, { decimals: 2 });
  const fields: {
    field: DividendIncomeField;
    min: number;
    max: number;
    step: number;
    currency?: boolean;
  }[] = [
    { field: "netIncome", min: 0, max: DIVIDEND_INCOME_MAX_AMOUNT, step: 1, currency: true },
    { field: "annualYield", min: 0, max: 100, step: 0.1 },
    { field: "taxRate", min: 0, max: 99.99, step: 0.1 },
    { field: "annualAllowance", min: 0, max: DIVIDEND_INCOME_MAX_AMOUNT, step: 1, currency: true },
    { field: "lowerYield", min: 0, max: input.annualYield, step: 0.1 },
  ];
  const result = calculation.ok ? calculation.result : null;

  return (
    <CalculatorLayout>
      <div className="space-y-5 rounded-card border border-border bg-background p-6">
        <div className="space-y-1.5">
          <label htmlFor="dividend-period" className="block text-sm font-medium text-foreground">{copy("period")}</label>
          <Select
            id="dividend-period"
            value={input.period}
            onChange={(event) => {
              const period = event.target.value === "annual" ? "annual" : "monthly";
              if (period === input.period) return;
              edit({ ...input, period, netIncome: roundAmount(period === "annual" ? input.netIncome * 12 : input.netIncome / 12) });
            }}
          >
            <option value="monthly">{copy("monthly")}</option>
            <option value="annual">{copy("annual")}</option>
          </Select>
        </div>
        {fields.map(({ field, currency, ...limits }) => (
          <CalculatorInput
            key={field}
            id={`dividend-${field}`}
            label={copy(field === "netIncome" ? "targetIncome" : field)}
            value={input[field]}
            onChange={(value) => edit({ ...input, [field]: value })}
            {...limits}
            kind={currency ? "amount" : "decimal"}
            prefix={currency ? "€" : undefined}
            suffix={currency ? undefined : "%"}
            error={!calculation.ok && calculation.errors[field] ? copy(`errors.${field}`) : undefined}
          />
        ))}
      </div>
      <div className="space-y-6 rounded-card border border-border bg-background p-6">
        <div className="space-y-6" aria-live="polite" aria-atomic="true">
        {result ? <>
          <CalculatorResult items={[{
            label: copy("requiredCapital"),
            value: money(result.requiredCapital),
            highlight: true,
            id: "dividend-capital",
          }]} />
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <caption className="sr-only">{copy("incomeBreakdown")}</caption>
              <thead><tr className="border-b border-border text-muted-foreground">
                <th scope="col" className="py-2 text-left font-medium">{copy("incomeBreakdown")}</th>
                <th scope="col" className="px-2 py-2 text-right font-medium">{copy("monthly")}</th>
                <th scope="col" className="py-2 text-right font-medium">{copy("annual")}</th>
              </tr></thead>
              <tbody>{([
                ["grossIncome", result.annualGross], ["tax", result.annualTax], ["netIncome", result.annualNet],
              ] as const).map(([label, amount]) => <tr key={label} className="border-b border-border">
                <th scope="row" className="py-3 text-left font-medium">{copy(label)}</th>
                <td className="px-2 py-3 text-right font-mono whitespace-nowrap">{money(amount / 12)}</td>
                <td className="py-3 text-right font-mono whitespace-nowrap">{money(amount)}</td>
              </tr>)}</tbody>
            </table>
          </div>
          <section aria-labelledby="dividend-sensitivity" className="space-y-3 border-t border-border pt-5">
            <h2 id="dividend-sensitivity" className="font-semibold text-foreground">{copy("sensitivityTitle")}</h2>
            <CalculatorResult items={[
              {
                label: copy("lowerRequiredCapital"),
                value: result.lowerRequiredCapital === null ? copy("unreachable") : money(result.lowerRequiredCapital),
                text: result.lowerRequiredCapital === null,
                id: "dividend-lower-capital",
              },
              ...(result.lowerRequiredCapital === null ? [] : [{
                label: copy("extraCapital"),
                value: money(result.lowerRequiredCapital - result.requiredCapital),
              }]),
              {
                label: copy("lowerMonthlyNet"),
                value: money(result.lowerAnnualNet / 12),
                id: "dividend-lower-net",
              },
              { label: copy("monthlyShortfall"), value: money(result.annualShortfall / 12) },
            ]} />
          </section>
        </> : <p className="text-sm text-muted-foreground">{copy("errors.summary")}</p>}
        </div>
        {result && <ResultSaveCard topic="dividends" />}
        <p className="border-t border-border pt-4 text-sm leading-6 text-muted-foreground">{copy("assumptions")}</p>
      </div>
    </CalculatorLayout>
  );
}
