import { useEffect, useRef, useState } from "react";
import CalculatorInput from "./CalculatorInput";
import CalculatorLayout from "./CalculatorLayout";
import CalculatorResult from "./CalculatorResult";
import { trackResultSignupClick } from "./ResultSignupLink";
import { SelectField } from "@/components/ui/selectField";
import { appSignupUrl } from "@/lib/appLinks";
import { computeRecibosVerdes, RECIBOS_VERDES_EXAMPLE, RECIBOS_VERDES_SITUATIONS, type RecibosVerdesInput } from "@/lib/calculators/recibosVerdes";
import { getPageType, pushGtmEvent } from "@/lib/gtm";
import { formatMoney, formatPercent } from "@/lib/numberFormat";
import { ReactTranslationsProvider, useTranslations } from "@/lib/reactTranslations";
import type { Lang } from "@/lib/routes";
import { monthLabel, reportingLabel } from "./recibosVerdesGuide";

export default function RecibosVerdesCalculatorComp({ locale }: { locale: Lang }) {
  return <ReactTranslationsProvider locale={locale}><Calculator /></ReactTranslationsProvider>;
}

function Calculator() {
  const { t, locale } = useTranslations();
  const [input, setInput] = useState<RecibosVerdesInput>(RECIBOS_VERDES_EXAMPLE);
  const used = useRef(false);
  const calculation = computeRecibosVerdes(input);
  const valid = calculation.ok;
  const result = calculation.ok ? calculation.result : null;
  const errors = calculation.ok ? {} : calculation.errors;
  const text = (key: string, values?: Record<string, string>) => t(`tools.recibosVerdes.${key}`, values);
  const money = (cents: number) => formatMoney(locale, cents / 100, { decimals: 2 });
  const update = <K extends keyof RecibosVerdesInput>(key: K, value: RecibosVerdesInput[K]) => setInput((current) => ({
    ...current, [key]: value, ...(key === "situation" && value === "employment" ? { adjustment: 0 } : {}),
  }));

  useEffect(() => {
    if (input === RECIBOS_VERDES_EXAMPLE || !valid || used.current) return;
    used.current = true;
    pushGtmEvent({ event: "tool_used", tool: "recibos_verdes", page_type: getPageType() });
  }, [input, valid]);

  return <CalculatorLayout>
    <div className="space-y-5 rounded-card border border-border bg-background p-6">
      <p className="text-sm text-muted-foreground">{text("scopeShort")}</p>
      <SelectField id="rv-period" label={text("fields.period")} value={String(input.declarationMonth)}
        options={[1, 4, 7, 10].map((month) => ({ value: String(month), label: monthLabel(locale, 2026, month) }))}
        onChange={(value) => update("declarationMonth", Number(value))} help={text("incomePeriod", { period: reportingLabel(locale, input.year, input.declarationMonth) })} />
      {(["services", "goods"] as const).map((field) => <CalculatorInput key={field} id={`rv-${field}`} label={text(`fields.${field}`)}
        value={input[field]} onChange={(value) => update(field, value)} min={0} max={1000000} kind="amount" step={0.01} prefix="€"
        helpText={text(`help.${field}`)} error={errors[field] ? text("error") : undefined} />)}
      <SelectField<RecibosVerdesInput["category"]> id="rv-category" label={text("fields.category")} value={input.category}
        options={(["independent", "soleTrader"] as const).map((value) => ({ value, label: text(`categories.${value}`) }))}
        onChange={(value) => update("category", value)} />
      <SelectField<RecibosVerdesInput["situation"]> id="rv-situation" label={text("fields.situation")} value={input.situation}
        options={RECIBOS_VERDES_SITUATIONS.map((value) => ({ value, label: text(`situations.${value}`) }))}
        onChange={(value) => update("situation", value)} help={text(`conditions.${input.situation}`)} />
      {input.situation !== "employment" && <SelectField id="rv-adjustment" label={text("fields.adjustment")} value={String(input.adjustment)}
        options={Array.from({ length: 11 }, (_, i) => i * 5 - 25).map((value) => ({ value: String(value), label: formatPercent(locale, value, { decimals: 0, sign: value > 0 ? "always" : "auto" }) }))}
        onChange={(value) => update("adjustment", Number(value))} help={text("help.adjustment")} />}
    </div>
    <div className="space-y-5 rounded-card border border-border bg-background p-6">
      <div aria-live="polite">
        {result ? <>
          <CalculatorResult items={[
            { label: text("result.reserve"), value: money(result.reserveCents), highlight: true, id: "rv-reserve" },
            { label: text("result.monthly"), value: money(result.monthlyCents), id: "rv-monthly" },
            { label: text("result.total"), value: money(result.totalCents) },
            { label: text("result.relevant"), value: money(result.relevantCents) },
            ...(input.situation !== "ordinary" ? [{ label: text("result.ordinary"), value: money(result.ordinaryCents) }] : []),
          ]} />
          <p className="mt-3 text-sm text-muted-foreground">{text("reserveNote")}</p>
          <h2 className="mt-5 text-sm font-semibold">{text("scheduleTitle")}</h2>
          <p className="mt-2 text-sm text-muted-foreground">{text("declarationNote", { period: reportingLabel(locale, input.year, input.declarationMonth), declaration: monthLabel(locale, input.year, input.declarationMonth) })}</p>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead><tr className="border-b border-border"><th className="py-2 pr-3">{text("contributionMonth")}</th><th className="py-2">{text("paymentWindow")}</th></tr></thead>
              <tbody>{result.schedule.payments.map((entry) => <tr key={entry.contributionMonth} className="border-b border-border">
                <th scope="row" className="py-2 pr-3 font-normal">{monthLabel(locale, entry.contributionYear, entry.contributionMonth)}</th>
                <td className="py-2">{text("window", { month: monthLabel(locale, entry.paymentYear, entry.paymentMonth) })}</td>
              </tr>)}</tbody>
            </table>
          </div>
          <p className="mt-3 text-sm text-muted-foreground">{text("scheduleNote")}</p>
        </> : <p className="text-sm text-muted-foreground">{text("error")}</p>}
      </div>
      {result && <div className="space-y-2 border-t border-border pt-4">
        <h2 className="text-sm font-semibold">{text("nextStepHeadline")}</h2>
        <p className="text-sm text-muted-foreground">{text("nextStepDescription")}</p>
        <a href={appSignupUrl(locale)} onClick={trackResultSignupClick} className="text-sm font-medium text-primary underline underline-offset-4">{text("nextStepCta")}</a>
      </div>}
    </div>
  </CalculatorLayout>;
}
