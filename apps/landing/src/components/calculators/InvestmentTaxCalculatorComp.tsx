import { useEffect, useRef, useState } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { RadioGroup } from "@/components/ui/radioGroup";
import CalculatorInput from "./CalculatorInput";
import CalculatorLayout from "./CalculatorLayout";
import CalculatorResult from "./CalculatorResult";
import PortfolioSalesReview from "./PortfolioSalesReview";
import ResultSaveCard from "./ResultSaveCard";
import {
  ASSET_KINDS,
  BROKER_LOCATIONS,
  INVESTMENT_TAX_EXAMPLE,
  INVESTMENT_TAX_LIMITS,
  INVESTMENT_TAX_YEARS,
  compulsoryAggregationCents,
  computeInvestmentTax,
  type BrokerLocation,
  type InvestmentOperation,
  type InvestmentTaxInput,
} from "@/lib/calculators/investmentTax";
import { getPageType, pushGtmEvent } from "@/lib/gtm";
import type { Lang } from "@/lib/i18nLocale";
import { formatMoney, formatPercent } from "@/lib/numberFormat";
import { ReactTranslationsProvider, useTranslations } from "@/lib/reactTranslations";
import { Button } from "@/components/ui/button";
import { FieldMessage } from "@/components/ui/fieldMessage";
import { Select } from "@/components/ui/select";

const k = (key: string) => `tools.investmentTax.${key}`;

export default function InvestmentTaxCalculatorComp({ locale }: { locale: Lang }) {
  return (
    <ReactTranslationsProvider locale={locale}>
      <InvestmentTaxCalculator />
    </ReactTranslationsProvider>
  );
}

function InvestmentTaxCalculator() {
  const { t, locale } = useTranslations();
  const [input, setInput] = useState<InvestmentTaxInput>(INVESTMENT_TAX_EXAMPLE);
  const used = useRef(false);
  const calculation = computeInvestmentTax(input);
  const valid = calculation.ok;
  const errors: Record<string, string> = calculation.ok ? {} : calculation.errors;
  const result = calculation.ok ? calculation.result : null;

  useEffect(() => {
    if (input === INVESTMENT_TAX_EXAMPLE || !valid || used.current) return;
    used.current = true;
    // Metadata only: never the amounts, the lots, the income or the result.
    pushGtmEvent({ event: "tool_used", tool: "investment_tax", page_type: getPageType() });
  }, [input, valid]);

  const money = (value: number) => formatMoney(locale, value, { decimals: 2 });
  const saleLabel = (operation: NonNullable<typeof result>["operations"][number]) =>
    t(k("result.saleRow"), {
      number: String(operation.index + 1),
      asset: t(k(`assets.${operation.asset}`)),
      days: String(operation.days),
      exclusion: formatPercent(locale, operation.exclusionPercent, { decimals: 0 }),
    });
  const deadline = new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "UTC" }).format(
    new Date(Date.UTC(input.year + 1, 7, 31)),
  );
  const values = {
    year: String(input.year),
    threshold: formatMoney(locale, compulsoryAggregationCents(input.year) / 100, { decimals: 0 }),
    deadline,
  };
  const errorMessage = (code: string) =>
    t(k(`errors.${code}`), {
      ...values,
      amount: formatMoney(locale, INVESTMENT_TAX_LIMITS.amount, { decimals: 0 }),
      days: String(INVESTMENT_TAX_LIMITS.days),
    });

  const setOperation = (index: number, patch: Partial<InvestmentOperation>) =>
    setInput((current) => ({
      ...current,
      operations: current.operations.map((operation, position) =>
        position === index ? { ...operation, ...patch } : operation,
      ),
    }));

  const saleField = (index: number, field: "days" | "acquisition" | "realisation" | "expenses") => {
    const code = errors[`${index}.${field}`];
    return (
      <CalculatorInput
        id={`investmentTax-${field}-${index}`}
        label={t(k(`fields.${field}`))}
        value={input.operations[index][field]}
        onChange={(value) => setOperation(index, { [field]: value })}
        min={0}
        kind={field === "days" ? "whole" : "amount"}
        max={field === "days" ? INVESTMENT_TAX_LIMITS.days : INVESTMENT_TAX_LIMITS.amount}
        prefix={field === "days" ? undefined : "€"}
        suffix={field === "days" ? t(k("fields.daysUnit")) : undefined}
        helpText={index === 0 ? t(k(`help.${field}`), values) : undefined}
        error={code ? errorMessage(code) : undefined}
      />
    );
  };

  const amountField = (field: "priorLosses" | "otherIncome") => {
    const code = errors[field];
    return (
      <CalculatorInput
        id={`investmentTax-${field}`}
        label={t(k(`fields.${field}`))}
        value={input[field]}
        onChange={(value) => setInput((current) => ({ ...current, [field]: value }))}
        min={0}
        kind="amount"
        max={INVESTMENT_TAX_LIMITS.amount}
        prefix="€"
        helpText={t(k(`help.${field}`), values)}
        error={code ? errorMessage(code) : undefined}
      />
    );
  };

  return (
    <CalculatorLayout>
      <div className="space-y-6 rounded-card border border-border bg-background p-6">
        <RadioGroup
          name="investmentTax-year"
          legend={t(k("fields.year"))}
          variant="segmented"
          value={String(input.year)}
          onChange={(value) => setInput((current) => ({
            ...current,
            year: INVESTMENT_TAX_YEARS.find((option) => String(option) === value) ?? current.year,
          }))}
          options={INVESTMENT_TAX_YEARS.map((value) => ({ value: String(value), label: String(value) }))}
        />
        <PortfolioSalesReview year={input.year} onApply={(operations, replace, year) => setInput((current) => ({
          ...current,
          year: replace ? year : current.year,
          operations: replace ? operations : [...current.operations, ...operations],
        }))} />
        <fieldset className="space-y-4">
          <legend className="mb-3 text-lg font-semibold">{t(k("sections.sales"))}</legend>
          <FieldMessage>{t(k("help.operations"), values)}</FieldMessage>
          {input.operations.map((operation, index) => (
            <fieldset key={index} className="space-y-3 rounded-md border border-border p-4">
              <legend className="px-1 text-sm font-medium text-foreground">
                {t(k("saleLabel"), { number: String(index + 1) })}
              </legend>
              <div className="space-y-1.5">
                <label htmlFor={`investmentTax-asset-${index}`} className="block text-sm font-medium text-foreground">
                  {t(k("fields.asset"))}
                </label>
                <Select
                  id={`investmentTax-asset-${index}`}
                  value={operation.asset}
                  onChange={(event) => setOperation(index, { asset: event.currentTarget.value as InvestmentOperation["asset"] })}
                >
                  {ASSET_KINDS.map((asset) => (
                    <option key={asset} value={asset}>{t(k(`assets.${asset}`))}</option>
                  ))}
                </Select>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                {operation.acquiredOn && operation.soldOn ? (
                  <div className="space-y-1.5">
                    <p className="font-mono text-sm tabular-nums">{operation.acquiredOn} → {operation.soldOn} · {operation.days} {t(k("fields.daysUnit"))}</p>
                    {errors[`${index}.soldOn`] && (
                      <FieldMessage tone="error" role="alert">{errorMessage(errors[`${index}.soldOn`])}</FieldMessage>
                    )}
                  </div>
                ) : saleField(index, "days")}
                {saleField(index, "expenses")}
                {saleField(index, "acquisition")}
                {saleField(index, "realisation")}
              </div>
              <div className="flex justify-end">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    setInput((current) => ({
                      ...current,
                      operations: current.operations.filter((_, position) => position !== index),
                    }))
                  }
                >
                  {t(k("remove"))}
                </Button>
              </div>
            </fieldset>
          ))}
          {errors.operations && <FieldMessage tone="error" role="alert">{errorMessage(errors.operations)}</FieldMessage>}
          <Button
            type="button"
            variant="secondary"
            onClick={() =>
              setInput((current) => ({
                ...current,
                operations: [
                  ...current.operations,
                  { asset: "shares", days: 0, acquisition: 0, realisation: 0, expenses: 0 },
                ],
              }))
            }
          >
            {t(k("add"))}
          </Button>
        </fieldset>
        <div className="border-t border-border pt-5">
          <fieldset className="space-y-3">
            <legend className="mb-3 text-lg font-semibold">{t(k("sections.income"))}</legend>
            {amountField("otherIncome")}
            {amountField("priorLosses")}
            <label className="flex cursor-pointer items-start gap-3 text-sm font-medium text-foreground">
              <Checkbox
                id="investmentTax-joint"
                checked={input.joint}
                onChange={(event) => setInput((current) => ({ ...current, joint: event.target.checked }))}
                className="mt-1"
              />
              <span>{t(k("fields.joint"))}</span>
            </label>
            <FieldMessage>{t(k("help.joint"), values)}</FieldMessage>
          </fieldset>
        </div>
        <div className="border-t border-border pt-5">
          <RadioGroup
            name="investmentTax-broker"
            legend={t(k("fields.broker"))}
            value={input.broker}
            onChange={(location) => setInput((current) => ({ ...current, broker: location }))}
            options={BROKER_LOCATIONS.map((location: BrokerLocation) => ({
              value: location,
              label: t(k(`broker.${location}`)),
            }))}
            help={t(k(`help.broker.${input.broker}`), values)}
            className="space-y-2"
          />
        </div>
      </div>
      <div className="space-y-5 rounded-card border border-border bg-background p-6 lg:sticky lg:top-24">
        {!result && <p className="text-sm text-muted-foreground">{t(k("errors.summary"))}</p>}
        {result && (
          <>
            <CalculatorResult
              items={[
                {
                  label: t(k("result.setAside"), values),
                  value: money(result.setAside),
                  highlight: true,
                  id: "investmentTax-setAside",
                },
                ...(result.chosen
                  ? [
                      {
                        label: t(k("result.chosenLabel")),
                        value: t(k(`result.chosen.${result.chosen.kind}`), values),
                        text: true,
                      },
                      { label: t(k("result.standalone")), value: money(result.standaloneTax) },
                      { label: t(k("result.aggregated")), value: money(result.aggregatedTax) },
                      ...(result.compulsory.applies
                        ? [{ label: t(k("result.mixed")), value: money(result.mixedTax) }]
                        : []),
                    ]
                  : []),
                { label: t(k("result.taxableBalance")), value: money(result.taxableBalance) },
                { label: t(k("result.gains")), value: money(result.gains) },
                { label: t(k("result.losses")), value: money(result.losses) },
                { label: t(k("result.excluded")), value: money(result.excluded) },
                { label: t(k("result.fees")), value: money(result.fees) },
                ...(result.priorLosses > 0
                  ? [{ label: t(k("result.priorLosses")), value: money(result.priorLosses) }]
                  : []),
                {
                  label: t(k("result.effectiveRate")),
                  value: formatPercent(locale, result.effectivePercent, { decimals: 1 }),
                },
                { label: t(k("result.withholding")), value: money(0) },
              ]}
            />
            {result.chosen && (
              <p className="rounded-md bg-paper-2 p-3 text-sm text-foreground">
                {t(k(`result.difference.${result.chosen.kind}`), {
                  ...values,
                  saving: money(Math.abs(result.difference)),
                })}
              </p>
            )}
            {result.compulsory.applies && (
              <p className="rounded-md border border-warning/40 bg-warning/10 p-3 text-sm text-foreground">
                {t(k("result.compulsoryYes"), { ...values, short: money(result.compulsory.shortBalance) })}
              </p>
            )}
            {result.isLoss && (
              <p className="text-sm text-foreground">{t(k("result.loss"), { ...values, loss: money(result.loss) })}</p>
            )}
            {!result.isLoss && !result.chosen && <p className="text-sm text-foreground">{t(k("result.zero"))}</p>}
            <div className="@container space-y-2">
              <p className="text-sm font-medium text-foreground">{t(k("result.tableTitle"))}</p>
              {/* The table needs about 36rem; in a narrower panel each sale is a short list instead. */}
              <ul className="@xl:hidden">
                {result.operations.map((operation) => (
                  <li key={operation.index} className="border-t border-border/70 py-3 text-sm">
                    <p className="text-foreground">{saleLabel(operation)}</p>
                    <dl className="mt-1 space-y-0.5">
                      {(
                        [
                          ["tableGain", operation.gain],
                          ["tableExcluded", operation.excluded],
                          ["tableTaxed", operation.taxed],
                        ] as const
                      ).map(([column, value]) => (
                        <div key={column} className="flex flex-wrap items-baseline justify-between gap-x-3">
                          <dt className="text-muted-foreground">{t(k(`result.${column}`))}</dt>
                          <dd className="ml-auto font-mono tabular-nums">{money(value)}</dd>
                        </div>
                      ))}
                    </dl>
                  </li>
                ))}
              </ul>
              <div className="hidden overflow-x-auto @xl:block">
                <table className="w-full">
                  <thead>
                    <tr className="text-left text-xs font-medium text-muted-foreground">
                      <th scope="col" className="pb-2 pr-3 font-medium">{t(k("result.tableSale"))}</th>
                      <th scope="col" className="pb-2 pr-3 font-medium">{t(k("result.tableGain"))}</th>
                      <th scope="col" className="pb-2 pr-3 font-medium">{t(k("result.tableExcluded"))}</th>
                      <th scope="col" className="pb-2 font-medium">{t(k("result.tableTaxed"))}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.operations.map((operation) => (
                      <tr key={operation.index} className="border-t border-border/70">
                        <th scope="row" className="py-1.5 pr-3 text-left font-normal text-foreground">
                          {saleLabel(operation)}
                        </th>
                        <td className="py-1.5 pr-3 font-mono tabular-nums">{money(operation.gain)}</td>
                        <td className="py-1.5 pr-3 font-mono tabular-nums">{money(operation.excluded)}</td>
                        <td className="py-1.5 font-mono tabular-nums">{money(operation.taxed)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            <ResultSaveCard topic="investments" />
            <div className="space-y-1">
              <FieldMessage>
                {t(k("result.declaration"), {
                  ...values,
                  form:
                    result.declaration === "anexoG"
                      ? t(k("result.declarationAnexoG"))
                      : t(k("result.declarationAnexoJ")),
                })}
              </FieldMessage>
              <FieldMessage>{t(k("result.withholdingNone"), values)}</FieldMessage>
              <FieldMessage>{t(k("result.estimateNote"), values)}</FieldMessage>
            </div>
          </>
        )}
        <p className="sr-only" aria-live="polite" aria-atomic="true">
          {result ? `${t(k("result.setAside"), values)}: ${money(result.setAside)}` : ""}
        </p>
      </div>
    </CalculatorLayout>
  );
}
