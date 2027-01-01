import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { CheckboxField } from "@/components/ui/checkbox";
import { DateField } from "@/components/ui/dateField";
import { FieldMessage } from "@/components/ui/fieldMessage";
import { SelectField } from "@/components/ui/selectField";
import { CRYPTO_DISPOSAL_KINDS, CRYPTO_TAX, CRYPTO_TAX_EXAMPLE, computeCryptoTax, cryptoIncomeYear, type CryptoSale, type CryptoTaxInput } from "@/lib/calculators/cryptoTax";
import { getPageType, pushGtmEvent } from "@/lib/gtm";
import type { Lang } from "@/lib/i18nLocale";
import { formatMoney, formatNumber } from "@/lib/numberFormat";
import { ReactTranslationsProvider, useTranslations } from "@/lib/reactTranslations";
import CalculatorInput from "./CalculatorInput";
import CalculatorLayout from "./CalculatorLayout";
import CalculatorResult from "./CalculatorResult";
import ResultSaveCard from "./ResultSaveCard";

const k = (key: string) => `tools.cryptoTax.${key}`;

export default function CryptoTaxCalculatorComp({ locale }: { locale: Lang }) {
  return <ReactTranslationsProvider locale={locale}><CryptoTaxCalculator /></ReactTranslationsProvider>;
}

function CryptoTaxCalculator() {
  const { t, locale } = useTranslations();
  const [input, setInput] = useState<CryptoTaxInput>(CRYPTO_TAX_EXAMPLE);
  const used = useRef(false);
  // The first sale's date sets the income year; a sale of another year gets an error.
  const year = cryptoIncomeYear(input.sales);
  const calculation = computeCryptoTax({ ...input, year });
  const valid = calculation.ok;
  const errors = calculation.ok ? {} : calculation.errors;
  const result = calculation.ok ? calculation.result : null;
  const money = (value: number) => formatMoney(locale, value, { decimals: 2 });
  const error = (field: string) => errors[field] ? t(k(`errors.${errors[field]}`), { year: String(year) }) : undefined;

  useEffect(() => {
    if (input === CRYPTO_TAX_EXAMPLE || !valid || used.current) return;
    used.current = true;
    // Metadata only: no dates, amounts, lot details or results leave the calculator.
    pushGtmEvent({ event: "tool_used", tool: "crypto_tax", page_type: getPageType() });
  }, [input, valid]);

  const setSale = (index: number, patch: Partial<CryptoSale>) => setInput((current) => ({
    ...current, sales: current.sales.map((sale, position) => position === index ? { ...sale, ...patch } : sale),
  }));

  const dateField = (index: number, field: "acquired" | "disposed") => {
    const id = `cryptoTax-${field}-${index}`;
    const message = error(`${index}.${field}`);
    return (
      <DateField id={id} label={t(k(`fields.${field}`))} error={message} value={input.sales[index][field]}
        min={field === "disposed" ? CRYPTO_TAX.effectiveFrom : "2009-01-01"} max={CRYPTO_TAX.effectiveTo}
        onChange={(value) => setSale(index, { [field]: value })} />
    );
  };

  return (
    <CalculatorLayout>
      <div className="space-y-6 rounded-card border border-border p-6">
        <p className="text-sm font-medium">{t(k("year"), { year: String(year) })}</p>
        <p className="text-sm leading-6 text-muted-foreground">{t(k("scope"))}</p>
        <div className="space-y-4">
          {(["resident", "eligibleJurisdictions", "fifoConfirmed"] as const).map((field) => (
            <CheckboxField key={field} id={`cryptoTax-${field}`} label={t(k(`confirm.${field}`))}
              checked={input[field]} onChange={(checked) => setInput((current) => ({ ...current, [field]: checked }))}
              error={error(field)} />
          ))}
        </div>
        <fieldset className="space-y-4">
          <legend className="mb-3 text-lg font-semibold">{t(k("sales"))}</legend>
          <FieldMessage>{t(k("fifoHelp"))}</FieldMessage>
          <FieldMessage>{t(k("feesHelp"))}</FieldMessage>
          {input.sales.map((sale, index) => {
            const kindId = `cryptoTax-kind-${index}`;
            const kindError = error(`${index}.kind`);
            return (
              <fieldset key={index} className="space-y-4 rounded-md border border-border p-4">
                <legend className="px-1 text-sm font-medium">{t(k("lot"), { number: formatNumber(locale, index + 1) })}</legend>
                <SelectField id={kindId} label={t(k("fields.kind"))} error={kindError} value={sale.kind}
                    onChange={(kind) => setSale(index, { kind })}>
                    {CRYPTO_DISPOSAL_KINDS.map((kind) => <option key={kind} value={kind}>{t(k(`kinds.${kind}`))}</option>)}
                </SelectField>
                <div className="grid gap-4 sm:grid-cols-2">
                  {dateField(index, "acquired")}
                  {dateField(index, "disposed")}
                  {(["acquisition", "proceeds", "purchaseFees", "saleFees"] as const).map((field) => (
                    <CalculatorInput key={field} id={`cryptoTax-${field}-${index}`} label={t(k(`fields.${field}`))}
                      value={sale[field]} onChange={(value) => setSale(index, { [field]: value })}
                      prefix="€" min={0} max={CRYPTO_TAX.maxAmount} kind="amount" step={0.01} error={error(`${index}.${field}`)} />
                  ))}
                </div>
                <Button type="button" variant="ghost" size="sm" onClick={() => setInput((current) => ({
                  ...current, sales: current.sales.filter((_, position) => position !== index),
                }))}>{t(k("remove"))}</Button>
              </fieldset>
            );
          })}
          {errors.sales && <FieldMessage tone="error">{error("sales")}</FieldMessage>}
          <Button type="button" variant="outline" onClick={() => setInput((current) => ({
            ...current, sales: [...current.sales, { kind: "cash", acquired: "", disposed: "", acquisition: NaN, proceeds: NaN, purchaseFees: 0, saleFees: 0 }],
          }))}>{t(k("add"))}</Button>
        </fieldset>
      </div>
      <div className="min-w-0 space-y-6">
        <h2 className="text-xl font-semibold">{t(k("result.title"), { year: String(year) })}</h2>
        {!result && <p role="alert" className="rounded-md border border-warning/40 p-4 text-sm">{t(k("blocked"))}</p>}
        {result && <>
          <CalculatorResult items={[
            { label: t(k("result.tax")), value: money(result.tax), highlight: true, id: "cryptoTax-tax" },
            ...(["balance", "taxable", "excludedGains", "excludedLosses", "fees"] as const).map((field) => ({ label: t(k(`result.${field}`)), value: money(result[field]) })),
          ]} />
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <caption className="mb-3 text-left font-medium">{t(k("result.table"))}</caption>
              <thead><tr className="text-left text-muted-foreground">
                <th scope="col" className="pb-2 pr-3 font-medium">{t(k("result.days"))}</th>
                <th scope="col" className="pb-2 pr-3 font-medium">{t(k("result.gain"))}</th>
                <th scope="col" className="pb-2 font-medium">{t(k("result.treatment"))}</th>
              </tr></thead>
              <tbody>{result.sales.map((sale, index) => <tr key={index} className="border-t border-border">
                <th scope="row" className="py-3 pr-3 text-left font-normal">
                  {t(k("lot"), { number: formatNumber(locale, index + 1) })}: {formatNumber(locale, sale.days)}
                </th>
                <td className="py-3 pr-3 font-mono tabular-nums">{money(sale.gain)}</td>
                <td className="py-3">{t(k(`result.${sale.excluded ? "excluded" : "included"}`))}</td>
              </tr>)}</tbody>
            </table>
          </div>
          <ResultSaveCard />
          <FieldMessage>{t(k("result.note"))}</FieldMessage>
          {result.balance < 0 && <FieldMessage>{t(k("result.loss"))}</FieldMessage>}
        </>}
        <p className="sr-only" aria-live="polite" aria-atomic="true">{result ? `${t(k("result.tax"))}: ${money(result.tax)}` : t(k("blocked"))}</p>
      </div>
    </CalculatorLayout>
  );
}
