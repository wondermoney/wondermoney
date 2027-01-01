import { useEffect, useRef, useState } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import CalculatorInput from "./CalculatorInput";
import CalculatorLayout from "./CalculatorLayout";
import CalculatorResult from "./CalculatorResult";
import ResultSaveCard from "./ResultSaveCard";
import {
  CAPITAL_GAINS_EXAMPLE,
  CAPITAL_GAINS_LIMITS,
  CAPITAL_GAINS_RELIEF,
  CAPITAL_GAINS_SALE_YEARS,
  CAPITAL_GAINS_TABLES,
  LETTING_RENT_LIMIT,
  SAVINGS_YEARLY_PAYMENT_BP,
  computeCapitalGains,
  effectiveRelief,
  type CapitalGainsField,
  type CapitalGainsInput,
} from "@/lib/calculators/propertyCapitalGains";
import { getPageType, pushGtmEvent } from "@/lib/gtm";
import type { Lang } from "@/lib/i18nLocale";
import { formatMoney, formatNumber, formatPercent, numberFormatter } from "@/lib/numberFormat";
import { ReactTranslationsProvider, useTranslations } from "@/lib/reactTranslations";
import { RadioGroup } from "@/components/ui/radioGroup";
import { Select } from "@/components/ui/select";
import { FieldMessage } from "@/components/ui/fieldMessage";

const k = (key: string) => `tools.propertyCapitalGains.${key}`;
const MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const CHECKLIST = ["domicile", "reinvest", "declare", "occupy", "register"] as const;
/** The conditions of each exemption, listed under the result. The calculator doesn't check them. */
const RELIEF_CONDITIONS = {
  homeUse: ["conditionUse", "conditionRent", "conditionPayer"],
  loan: ["conditionDeadline", "conditionLoan"],
  letting: ["conditionLettingBuy", "conditionLettingLet", "conditionLettingKeep", "conditionLettingDeclare", "conditionLettingLost"],
  savings: ["conditionSavingsWho", "conditionSavingsWhen", "conditionSavingsPayments", "conditionSavingsContract", "conditionLettingDeclare"],
} as const;

const CONDITION_TITLES = {
  homeUse: "relief.conditionsTitle",
  loan: "relief.conditionsTitle",
  letting: "relief.conditionsLettingTitle",
  savings: "relief.conditionsSavingsTitle",
} as const satisfies Record<keyof typeof RELIEF_CONDITIONS, string>;

export default function PropertyCapitalGainsCalculatorComp({ locale }: { locale: Lang }) {
  return (
    <ReactTranslationsProvider locale={locale}>
      <PropertyCapitalGainsCalculator />
    </ReactTranslationsProvider>
  );
}

function PropertyCapitalGainsCalculator() {
  const { t, locale } = useTranslations();
  const [input, setInput] = useState<CapitalGainsInput>(CAPITAL_GAINS_EXAMPLE);
  const used = useRef(false);
  const calculation = computeCapitalGains(input);
  const valid = calculation.ok;
  const errors = calculation.ok ? {} : calculation.errors;
  const result = calculation.ok ? calculation.result : null;

  useEffect(() => {
    if (input === CAPITAL_GAINS_EXAMPLE || !valid || used.current) return;
    used.current = true;
    // Metadata only: never the values, dates, income or result.
    pushGtmEvent({ event: "tool_used", tool: "property_capital_gains", page_type: getPageType() });
  }, [input, valid]);

  const money = (value: number) => formatMoney(locale, value, { decimals: 2 });
  const monthName = (month: number) =>
    new Intl.DateTimeFormat(locale, { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2026, month - 1, 1)));
  const limit = (value: number) => formatMoney(locale, value, { decimals: 0 });
  const rentLimit = limit(LETTING_RENT_LIMIT);
  const err = (field: CapitalGainsField) => {
    const code = (errors as Partial<Record<CapitalGainsField, string>>)[field];
    return code
      ? t(k(`errors.${code}`), {
          max: numberFormatter(locale).format(CAPITAL_GAINS_LIMITS.amount),
          year: String(CAPITAL_GAINS_TABLES.firstYear),
          saleYear: String(input.saleYear),
        })
      : undefined;
  };
  const amountField = (field: Exclude<CapitalGainsField, "purchaseYear" | "purchaseMonth" | "saleMonth">, help?: boolean) => (
    <CalculatorInput
      id={`capitalGains-${field}`}
      label={t(k(`fields.${field}`))}
      value={input[field] ?? Number.NaN}
      onChange={(value) => setInput((current) => ({ ...current, [field]: value }))}
      min={0}
      kind="amount"
      max={CAPITAL_GAINS_LIMITS.amount}
      prefix="€"
      helpText={help ? t(k(`help.${field}`), { rentLimit }) : undefined}
      error={err(field)}
    />
  );
  const monthSelect = (field: "purchaseMonth" | "saleMonth") => (
    <div className="space-y-1.5">
      <label htmlFor={`capitalGains-${field}`} className="block text-sm font-medium text-foreground">
        {t(k(`fields.${field}`))}
      </label>
      <Select
        id={`capitalGains-${field}`}
        value={input[field]}
        onChange={(event) => {
          const month = Number(event.currentTarget.value);
          setInput((current) => ({ ...current, [field]: month }));
        }}
        aria-invalid={errors[field] ? true : undefined}
      >
        {MONTHS.map((month) => (
          <option key={month} value={month}>{monthName(month)}</option>
        ))}
      </Select>
      {errors[field] && <FieldMessage tone="error" role="alert">{err(field)}</FieldMessage>}
    </div>
  );

  const relief = effectiveRelief(input);
  const reliefKind = relief === "loanAll" || relief === "loanPart" ? "loan" : relief;
  // The homes to let have the same conditions when the home sold was the own permanent one.
  const conditionLists: Array<keyof typeof RELIEF_CONDITIONS> = reliefKind === "none" ? [] : [reliefKind];
  if (input.ownPermanentHome && input.lettingReinvested > 0) conditionLists.push("letting");
  if (input.ownPermanentHome && input.retiredOr65 && input.savingsReinvested > 0) conditionLists.push("savings");
  const conditionValues = {
    rentLimit,
    yearlyPercent: formatPercent(locale, SAVINGS_YEARLY_PAYMENT_BP / 100, { decimals: 1 }),
    yearlyAmount: money((input.savingsReinvested * SAVINGS_YEARLY_PAYMENT_BP) / 10_000),
  };
  const reliefNote = () => {
    if (!result || result.reliefOutcome === "none") return undefined;
    const { homeUse, loan } = CAPITAL_GAINS_RELIEF;
    return t(k(`relief.${result.reliefOutcome}`), {
      limit: limit(reliefKind === "loan" ? loan.upTo : homeUse.reducedUpTo),
      excludedLimit: limit(homeUse.excludedUpTo),
      excluded: money(result.excludedGain),
      maxExcluded: limit(loan.maxExcludedGain),
      percent: formatPercent(locale, result.inclusionPercent, { decimals: 0 }),
    });
  };

  return (
    <CalculatorLayout>
      <div className="space-y-5 rounded-card border border-border bg-background p-6">
        <fieldset className="space-y-4">
          <legend className="mb-3 text-lg font-semibold">{t(k("sections.property"))}</legend>
          {amountField("saleValue")}
          {amountField("taxValue", true)}
          {amountField("purchaseValue", true)}
          <div className="grid gap-4 sm:grid-cols-2">
            <CalculatorInput
              id="capitalGains-purchaseYear"
              label={t(k("fields.purchaseYear"))}
              value={input.purchaseYear}
              onChange={(value) => setInput((current) => ({ ...current, purchaseYear: value }))}
              min={CAPITAL_GAINS_TABLES.firstYear}
              kind="whole"
              max={input.saleYear}
              error={err("purchaseYear")}
            />
            {monthSelect("purchaseMonth")}
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <RadioGroup
              name="capitalGains-saleYear"
              legend={t(k("fields.saleYear"))}
              value={String(input.saleYear)}
              options={CAPITAL_GAINS_SALE_YEARS.map((value) => ({ value: String(value), label: String(value) }))}
              onChange={(value) =>
                setInput((current) => ({
                  ...current,
                  saleYear: CAPITAL_GAINS_SALE_YEARS.find((year) => String(year) === value) ?? current.saleYear,
                }))
              }
            />
            {monthSelect("saleMonth")}
          </div>
          <p className="text-xs text-muted-foreground">{t(k("help.dates"))}</p>
        </fieldset>
        <div className="border-t border-border pt-5">
          <fieldset className="space-y-4">
            <legend className="mb-3 text-lg font-semibold">{t(k("sections.expenses"))}</legend>
            {amountField("purchaseExpenses", true)}
            {amountField("worksExpenses", true)}
            {amountField("saleExpenses", true)}
          </fieldset>
        </div>
        <div className="border-t border-border pt-5">
          <fieldset className="space-y-4">
            <legend className="mb-3 text-lg font-semibold">{t(k("sections.income"))}</legend>
            {amountField("otherIncome", true)}
            <label className="flex cursor-pointer items-start gap-3 text-sm font-medium text-foreground">
              <Checkbox
                id="capitalGains-joint"
                checked={input.joint}
                onChange={(event) => setInput((current) => ({ ...current, joint: event.target.checked }))}
                className="mt-1"
              />
              <span>{t(k("fields.joint"))}</span>
            </label>
            <p className="text-xs text-muted-foreground">{t(k("help.joint"))}</p>
          </fieldset>
        </div>
        <div className="border-t border-border pt-5">
          <fieldset className="space-y-4">
            <legend className="mb-3 text-lg font-semibold">{t(k("sections.reinvestment"))}</legend>
            <label className="flex cursor-pointer items-start gap-3 text-sm font-medium text-foreground">
              <Checkbox
                id="capitalGains-ownHome"
                checked={input.ownPermanentHome}
                onChange={(event) => setInput((current) => ({ ...current, ownPermanentHome: event.target.checked }))}
                className="mt-1"
              />
              <span>{t(k("fields.ownHome"))}</span>
            </label>
            {input.ownPermanentHome && (
              <>
                {amountField("reinvested", true)}
                {amountField("lettingReinvested", true)}
                <label className="flex cursor-pointer items-start gap-3 text-sm font-medium text-foreground">
                  <Checkbox
                    id="capitalGains-retiredOr65"
                    checked={input.retiredOr65}
                    onChange={(event) => setInput((current) => ({ ...current, retiredOr65: event.target.checked }))}
                    className="mt-1"
                  />
                  <span>{t(k("fields.retiredOr65"))}</span>
                </label>
                {input.retiredOr65 && amountField("savingsReinvested", true)}
                {amountField("loanRepaid", true)}
              </>
            )}
          </fieldset>
        </div>
        {!input.ownPermanentHome && (
          <div className="space-y-4 border-t border-border pt-5">
            <RadioGroup
              name="capitalGains-relief"
              legend={t(k("relief.title"))}
              legendClassName="text-lg font-semibold"
              variant="cards"
              columns={1}
              value={reliefKind}
              options={[
                { value: "none", label: t(k("relief.none")) },
                { value: "letting", label: t(k("relief.letting"), { rentLimit }) },
                // These two are for sales from 2027.
                ...(input.saleYear >= 2027
                  ? [
                      { value: "homeUse" as const, label: t(k("relief.homeUse")) },
                      { value: "loan" as const, label: t(k("relief.loan")) },
                    ]
                  : []),
              ]}
              onChange={(value) =>
                setInput((current) => ({ ...current, relief: value === "loan" ? "loanAll" : value }))
              }
              help={t(k("relief.help"))}
            />
            {reliefKind === "letting" && (
              <>
                {amountField("lettingReinvested", true)}
                {amountField("loanRepaid", true)}
              </>
            )}
            {reliefKind === "loan" && (
              <RadioGroup
                name="capitalGains-reliefLoan"
                legend={t(k("relief.loanAmount"))}
                variant="cards"
                columns={1}
                value={relief}
                options={[
                  { value: "loanAll", label: t(k("relief.loanAll")) },
                  { value: "loanPart", label: t(k("relief.loanPart")) },
                ]}
                onChange={(relief) => setInput((current) => ({ ...current, relief }))}
              />
            )}
          </div>
        )}
      </div>
      <div className="space-y-5 rounded-card border border-border bg-background p-6 lg:sticky lg:top-24">
        {!result && <p className="text-sm text-muted-foreground">{t(k("errors.summary"))}</p>}
        {result && (
          <>
            <CalculatorResult
              items={[
                { label: t(k("result.extraTax")), value: money(result.extraTax), highlight: true, id: "capitalGains-extraTax" },
              ]}
            />
            {(result.reliefOutcome !== "none" || result.coefficientFromEarlierYear) && (
              <div className="space-y-2 text-sm text-foreground">
                {result.reliefOutcome !== "none" && <p id="capitalGains-reliefNote">{reliefNote()}</p>}
                {result.coefficientFromEarlierYear && (
                  <p id="capitalGains-coefficientNote">
                    {t(k("result.coefficientNote"), {
                      saleYear: String(input.saleYear),
                      coefficientsYear: String(CAPITAL_GAINS_TABLES.coefficientsYear),
                      portaria: CAPITAL_GAINS_TABLES.portaria,
                    })}
                  </p>
                )}
              </div>
            )}
            <CalculatorResult
              items={[
                { label: t(k("result.cashAfter")), value: money(result.cashAfter) },
                ...(result.taxValueApplied
                  ? [{ label: t(k("result.realizationValue")), value: money(result.realizationValue) }]
                  : []),
                { label: t(k("result.gain")), value: money(result.gain) },
                {
                  label: t(k("result.adjustedPurchase")),
                  value: money(result.adjustedPurchase),
                },
                {
                  label: t(k("result.coefficient")),
                  value: result.coefficientApplied
                    ? `×${formatNumber(locale, result.coefficient, 2)}`
                    : t(k("result.coefficientNone"), { months: String(result.monthsHeld) }),
                },
                { label: t(k("result.expenses")), value: money(result.expenses) },
                ...(input.ownPermanentHome || relief === "letting"
                  ? [{ label: t(k("result.exemptPercent")), value: formatPercent(locale, result.exemptPercent, { decimals: 2 }) }]
                  : []),
                ...(result.excludedGain > 0
                  ? [{ label: t(k("result.excludedGain")), value: money(result.excludedGain) }]
                  : []),
                { label: t(k("result.taxableGain")), value: money(result.taxableGain) },
                {
                  label: t(k("result.includedIncome"), {
                    percent: formatPercent(locale, result.inclusionPercent, { decimals: 0 }),
                  }),
                  value: money(result.includedIncome),
                },
              ]}
            />
            <div className="space-y-2 text-sm">
              <p className="text-muted-foreground">{t(k("result.estimateNote"))}</p>
              {result.isLoss && <p className="text-foreground">{t(k("result.loss"))}</p>}
              {!result.isLoss && result.gain === 0 && <p className="text-foreground">{t(k("result.zero"))}</p>}
              {result.taxValueApplied && <p className="text-foreground">{t(k("result.taxValueApplied"))}</p>}
            </div>
            <ResultSaveCard />
            {conditionLists.map((list) => (
              <div key={list} className="space-y-2 text-sm">
                <p className="font-medium text-foreground">
                  {t(k(CONDITION_TITLES[list]))}
                </p>
                <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
                  {RELIEF_CONDITIONS[list].map((item) => (
                    <li key={item}>{t(k(`relief.${item}`), conditionValues)}</li>
                  ))}
                </ul>
                <p className="text-xs text-muted-foreground">{t(k("checklist.note"))}</p>
              </div>
            ))}
            {input.ownPermanentHome && (
              <div className="space-y-2 text-sm">
                <p className="font-medium text-foreground">{t(k("checklist.title"))}</p>
                <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
                  {CHECKLIST.map((item) => (
                    <li key={item}>{t(k(`checklist.${item}`))}</li>
                  ))}
                </ul>
                <p className="text-xs text-muted-foreground">{t(k("checklist.note"))}</p>
              </div>
            )}
          </>
        )}
        <p className="sr-only" aria-live="polite" aria-atomic="true">
          {result ? `${t(k("result.extraTax"))}: ${money(result.extraTax)}` : ""}
        </p>
      </div>
    </CalculatorLayout>
  );
}
