import { useEffect, useRef, useState } from "react";
import CalculatorInput from "./CalculatorInput";
import CalculatorLayout from "./CalculatorLayout";
import CalculatorResult from "./CalculatorResult";
import ResultSignupLink from "./ResultSignupLink";
import {
  CAR_LOAN_EXAMPLE,
  CAR_LOAN_LIMITS,
  computeCarLoan,
  isCashPurchase,
  type CarLoanField,
} from "@/lib/calculators/carLoan";
import { getPageType, pushGtmEvent } from "@/lib/gtm";
import type { Lang } from "@/lib/i18nLocale";
import { formatMoney, formatNumber, formatPercent } from "@/lib/numberFormat";
import { ReactTranslationsProvider, useTranslations } from "@/lib/reactTranslations";

const k = (key: string) => `tools.carLoan.${key}`;
const purchaseFields = ["price", "deposit"] as const;
const financingFields = ["termMonths", "annualRate", "upfrontFees", "monthlyFees"] as const;
const runningFields = [
  "monthlyFuel", "monthlyParking", "monthlyTolls", "annualInsurance", "annualTax",
  "annualMaintenance",
] as const;
const ownershipFields = ["ownershipYears", "resaleValue"] as const;
const countFields: ReadonlySet<CarLoanField> = new Set(["termMonths", "ownershipYears"]);
const percentFields: ReadonlySet<CarLoanField> = new Set(["annualRate"]);
const maxShownApr = 1000;

export default function CarLoanCalculatorComp({ locale }: { locale: Lang }) {
  return (
    <ReactTranslationsProvider locale={locale}>
      <CarLoanCalculator />
    </ReactTranslationsProvider>
  );
}

function CarLoanCalculator() {
  const { t, locale } = useTranslations();
  const [input, setInput] = useState(CAR_LOAN_EXAMPLE);
  const used = useRef(false);
  const calculation = computeCarLoan(input);
  const valid = calculation.ok;
  const cash = isCashPurchase(input);

  useEffect(() => {
    if (input === CAR_LOAN_EXAMPLE || !valid || used.current) return;
    used.current = true;
    pushGtmEvent({ event: "tool_used", tool: "car_loan", page_type: getPageType() });
  }, [input, valid]);

  const money = (value: number) => formatMoney(locale, value, { decimals: 2 });
  // Money coming back (the resale value) is shown as a deduction in the ledger.
  const deducted = (value: number) => `−${money(value)}`;
  const field = (id: CarLoanField) => {
    const error = calculation.ok ? undefined : calculation.errors[id];
    const max = CAR_LOAN_LIMITS[id];
    const isMoney = !countFields.has(id) && !percentFields.has(id);
    const formattedMax = isMoney
      ? formatMoney(locale, max, { decimals: 0 })
      : percentFields.has(id)
        ? formatPercent(locale, max, { decimals: 0 })
        : formatNumber(locale, max);
    return (
      <CalculatorInput
        key={id}
        id={`carLoan-${id}`}
        label={t(k(`fields.${id}`))}
        value={input[id]}
        onChange={(value) => setInput((current) => ({ ...current, [id]: value }))}
        min={countFields.has(id) ? 1 : 0}
        max={max}
        kind={isMoney ? "amount" : "decimal"}
        step={percentFields.has(id) ? 0.01 : 1}
        prefix={isMoney ? "€" : undefined}
        suffix={percentFields.has(id) ? "%" : undefined}
        error={error ? t(k(`errors.${error}`), { max: formattedMax }) : undefined}
      />
    );
  };

  const result = calculation.ok ? calculation.result : null;
  const apr = result?.apr;
  const aprText = apr == null
    ? t(k("aprUnavailable"))
    : apr > maxShownApr
      ? t(k("aprOver"), { max: formatPercent(locale, maxShownApr, { decimals: 0 }) })
      : formatPercent(locale, apr, { decimals: 2 });
  const horizon = result
    ? `${formatNumber(locale, result.ownershipYears)} ${t(k(result.ownershipYears === 1 ? "units.year" : "units.years"))}`
    : "";

  return (
    <CalculatorLayout>
      <div className="space-y-6 rounded-card border border-border bg-background p-6">
        <fieldset className="space-y-4">
          <legend className="mb-3 text-lg font-semibold">{t(k("financingTitle"))}</legend>
          {purchaseFields.map(field)}
          {cash ? (
            <p className="text-sm text-muted-foreground">{t(k("cashNote"))}</p>
          ) : (
            <>
              <p className="text-sm text-muted-foreground">{t(k("financingNote"))}</p>
              {financingFields.map(field)}
            </>
          )}
        </fieldset>
        <div className="border-t border-border pt-5">
          <fieldset className="space-y-4">
            <legend className="mb-3 text-lg font-semibold">{t(k("runningTitle"))}</legend>
            <p className="text-sm text-muted-foreground">{t(k("runningNote"))}</p>
            {runningFields.map(field)}
          </fieldset>
        </div>
        <div className="border-t border-border pt-5">
          <fieldset className="space-y-4">
            <legend className="mb-3 text-lg font-semibold">{t(k("ownershipTitle"))}</legend>
            <p className="text-sm text-muted-foreground">{t(k("ownershipNote"))}</p>
            {ownershipFields.map(field)}
          </fieldset>
        </div>
      </div>
      <div className="space-y-5 rounded-card border border-border bg-background p-6 lg:sticky lg:top-24">
        {!result && <p className="text-sm text-muted-foreground">{t(k("errors.summary"))}</p>}
        {result && (
          <>
            <CalculatorResult
              items={[
                {
                  label: t(k(cash ? "result.monthlyRunning" : "result.monthlyBudget")),
                  value: money(result.monthlyBudget),
                  highlight: true,
                  id: "carLoan-monthlyBudget",
                },
                ...(cash ? [] : [
                  { label: t(k("result.monthlyPayment")), value: money(result.monthlyPayment) },
                  { label: t(k("result.monthlyRunning")), value: money(result.monthlyRunning) },
                ]),
                { label: t(k("result.monthlyFuel")), value: money(result.monthlyFuel) },
                { label: t(k("result.monthlyParking")), value: money(result.monthlyParking) },
                { label: t(k("result.monthlyTolls")), value: money(result.monthlyTolls) },
                { label: t(k("result.monthlyInsurance")), value: money(result.monthlyInsurance) },
                { label: t(k("result.monthlyTax")), value: money(result.monthlyTax) },
                { label: t(k("result.monthlyMaintenance")), value: money(result.monthlyMaintenance) },
              ]}
            />
            <CalculatorResult
              items={[
                { label: t(k("result.cashAtPurchase")), value: money(result.cashAtPurchase) },
                ...(cash ? [] : [
                  { label: t(k("result.financedAmount")), value: money(result.financedAmount) },
                  { label: t(k("result.financingCost")), value: money(result.financingCost) },
                  { label: t(k("result.purchaseWithFinancing")), value: money(result.purchaseWithFinancing) },
                  { label: t(k("result.apr")), value: aprText },
                ]),
              ]}
            />
            <CalculatorResult
              items={[
                {
                  label: t(k("result.monthlyOwnershipCost")),
                  value: money(result.monthlyOwnershipCost),
                  highlight: true,
                  id: "carLoan-monthlyOwnershipCost",
                },
                { label: t(k("result.totalOwnershipCost"), { horizon }), value: money(result.totalOwnershipCost) },
                { label: t(k("result.depreciation"), { horizon }), value: money(result.depreciation) },
                ...(cash ? [] : [
                  { label: t(k("result.financingCostToSale")), value: money(result.financingCostToSale) },
                ]),
                { label: t(k("result.runningOverHorizon"), { horizon }), value: money(result.runningOverHorizon) },
                { label: t(k("result.resaleValue"), { horizon }), value: deducted(result.resaleValue) },
              ]}
            />
            <ResultSignupLink topic="loans" />
          </>
        )}
        {/* The answer is the ledger's headline; this line only announces it to screen readers. */}
        <p className="sr-only" aria-live="polite" aria-atomic="true">
          {result
            ? `${t(k(cash ? "result.monthlyRunning" : "result.monthlyBudget"))}: ${money(result.monthlyBudget)}. ${t(k("result.monthlyOwnershipCost"))}: ${money(result.monthlyOwnershipCost)}.`
            : ""}
        </p>
      </div>
    </CalculatorLayout>
  );
}
