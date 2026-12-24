import { useEffect, useRef, useState } from "react";
import CalculatorInput from "./CalculatorInput";
import CalculatorLayout from "./CalculatorLayout";
import CalculatorResult from "./CalculatorResult";
import ResultSignupLink from "./ResultSignupLink";
import { DateField } from "@/components/ui/dateField";
import { SelectField } from "@/components/ui/selectField";
import { computeTreasuryBonds, TREASURY_EXAMPLE, TREASURY_ISSUES, type TreasuryField, type TreasuryInput } from "@/lib/calculators/treasuryBonds";
import { getPageType, pushGtmEvent } from "@/lib/gtm";
import type { Lang } from "@/lib/i18nLocale";
import { formatMoney, formatPercent } from "@/lib/numberFormat";
import { ReactTranslationsProvider, useTranslations } from "@/lib/reactTranslations";

export default function TreasuryBondsCalculatorComp({ locale }: { locale: Lang }) {
  return <ReactTranslationsProvider locale={locale}><TreasuryBondsCalculator /></ReactTranslationsProvider>;
}

function TreasuryBondsCalculator() {
  const { t, locale } = useTranslations();
  const text = (key: string) => t(`tools.treasuryBonds.${key}`);
  const [input, setInput] = useState<TreasuryInput>({ ...TREASURY_EXAMPLE });
  const used = useRef(false);
  const calculation = computeTreasuryBonds(input);
  const valid = calculation.ok;
  useEffect(() => {
    if (!valid || used.current || JSON.stringify(input) === JSON.stringify(TREASURY_EXAMPLE)) return;
    used.current = true;
    pushGtmEvent({ event: "tool_used", tool: "treasury_bonds", page_type: getPageType() });
  }, [input, valid]);
  const set = <K extends TreasuryField>(field: K, value: TreasuryInput[K]) => setInput((current) => ({ ...current, [field]: value }));
  const error = (field: TreasuryField) => {
    const key = calculation.ok ? undefined : calculation.errors[field];
    return key ? text(`errors.${key}`) : undefined;
  };
  const result = calculation.ok ? calculation.result : null;
  const money = (value: number) => formatMoney(locale, value, { decimals: 2 });
  return <CalculatorLayout>
    <div className="space-y-4 rounded-card border border-border bg-background p-6">
      <SelectField id="treasury-issue" label={text("fields.issue")} value={input.issue}
        onChange={(value) => set("issue", value)} error={error("issue")}
        options={Object.entries(TREASURY_ISSUES).map(([value, issue]) => ({ value: value as TreasuryInput["issue"], label: issue.label }))} />
      <DateField id="treasury-settlement" label={text("fields.settlement")} value={input.settlement}
        onChange={(value) => set("settlement", value)} min="2026-06-15" max={TREASURY_ISSUES[input.issue].maturity}
        error={error("settlement")} />
      {(["nominal", "price", "purchaseFee", "couponFee", "redemptionFee", "couponTaxRate", "redemptionTax"] as const).map((field) =>
        <CalculatorInput key={field} id={`treasury-${field}`} label={text(`fields.${field}`)}
          value={input[field]} onChange={(value) => set(field, value)} min={0} kind={field === "price" || field === "couponTaxRate" ? "decimal" : "amount"} step={0.01}
          prefix={field === "couponTaxRate" ? undefined : "€"} suffix={field === "couponTaxRate" ? "%" : undefined}
          helpText={field === "redemptionTax" || field === "couponFee" ? text(`fields.${field}Help`) : undefined}
          error={error(field)} />)}
      <p className="text-sm text-muted-foreground">{text("assumption")}</p>
    </div>
    <div className="space-y-5 rounded-card border border-border bg-background p-6 lg:sticky lg:top-24">
      <div aria-live="polite" aria-atomic="true">
        {result ? <CalculatorResult items={[
          { label: text("result.yield"), value: result.netAnnualYield === null ? text("unavailable") : formatPercent(locale, result.netAnnualYield, { decimals: 2 }), highlight: true, id: "treasury-yield", text: result.netAnnualYield === null },
          ...(["purchase", "accrued", "initialOutlay", "grossCoupons", "totalTax", "totalFees", "maturityCash", "profit"] as const)
            .map((key) => ({ label: text(`result.${key}`), value: money(result[key]) })),
        ]} /> : <p className="text-sm text-muted-foreground">{text("errors.summary")}</p>}
      </div>
      <p className="text-sm text-muted-foreground">{text("taxScope")}</p>
      {result && <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <caption className="pb-2 text-left font-medium">{text("table.title")}</caption>
          <thead><tr>{(["date", "grossCoupon", "tax", "fees", "principal", "net"] as const).map((key) =>
            <th key={key} scope="col" className="py-2 pr-3 font-medium text-muted-foreground">{text(`table.${key}`)}</th>)}</tr></thead>
          <tbody>{result.flows.map((flow) => <tr key={flow.date} className="border-t border-border">
            <td className="whitespace-nowrap py-2 pr-3 font-mono"><time dateTime={flow.date}>{flow.date}</time></td>
            {(["grossCoupon", "tax", "fees", "principal", "net"] as const).map((key) =>
              <td key={key} className="whitespace-nowrap py-2 pr-3 text-right font-mono">{money(flow[key])}</td>)}
          </tr>)}</tbody>
        </table>
      </div>}
      {result && <ResultSignupLink topic="investments" />}
    </div>
  </CalculatorLayout>;
}
