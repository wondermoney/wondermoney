import { useEffect, useRef, useState } from "react";
import { AlertTriangle, CalendarClock, Check, CircleHelp, X } from "lucide-react";
import { CheckboxField } from "@/components/ui/checkbox";
import { FieldMessage } from "@/components/ui/fieldMessage";
import { ToggleGroup } from "@/components/ui/toggleGroup";
import {
  VAT_EXEMPTION,
  VAT_EXEMPTION_EXAMPLE,
  VAT_STATUSES,
  computeVatExemption,
  openJanuarySwitch,
  type VatConditionStatus,
  type VatExemptionInput,
  type VatVerdict,
} from "@/lib/calculators/vatExemption";
import { getPageType, pushGtmEvent } from "@/lib/gtm";
import type { Lang } from "@/lib/i18nLocale";
import { formatMoney, toIntlLocale } from "@/lib/numberFormat";
import { ReactTranslationsProvider, useTranslations } from "@/lib/reactTranslations";
import { useLisbonMonth } from "@/lib/useLisbonMonth";
import CalculatorInput from "./CalculatorInput";
import CalculatorLayout from "./CalculatorLayout";
import CalculatorNextSteps from "./CalculatorNextSteps";
import CalculatorResult from "./CalculatorResult";
import ResultSaveCard from "./ResultSaveCard";

const k = (key: string) => `tools.vatExemption.${key}`;

export default function VatExemptionCalculatorComp({ locale }: { locale: Lang }) {
  return <ReactTranslationsProvider locale={locale}><VatExemptionCalculator /></ReactTranslationsProvider>;
}

/** The mark and colour of a status: colour is never the only cue. */
const STATUS_STYLE: Record<VatConditionStatus, { Icon: typeof Check; className: string }> = {
  met: { Icon: Check, className: "text-success-text" },
  unmet: { Icon: X, className: "text-destructive-text" },
  warning: { Icon: AlertTriangle, className: "text-warning-text" },
};

const VERDICT_STATUS: Record<VatVerdict, VatConditionStatus | "unknown"> = {
  exempt: "met", startExempt: "met", canSwitch: "met",
  exemptUntilYearEnd: "warning",
  lostDuringYear: "unmet", lostFromJanuary: "unmet", exportExcluded: "unmet", staysNormal: "unmet",
  optionLocked: "unmet", startNormal: "unmet", restartBlocked: "unmet",
  outOfScope: "unknown",
};

function VatExemptionCalculator() {
  const { t, locale } = useTranslations();
  const [input, setInput] = useState<VatExemptionInput>(VAT_EXEMPTION_EXAMPLE);
  const used = useRef(false);
  const month = useLisbonMonth(null);
  const januarySwitch = month ? openJanuarySwitch(input, month) : null;
  const calculation = computeVatExemption(input);
  const valid = calculation.ok;
  const errors = calculation.ok ? {} : calculation.errors;
  const result = calculation.ok ? calculation.result : null;

  useEffect(() => {
    if (input === VAT_EXEMPTION_EXAMPLE || !valid || used.current) return;
    used.current = true;
    // Metadata only: no turnover, answers or verdict leave the calculator.
    pushGtmEvent({ event: "tool_used", tool: "vat_exemption", page_type: getPageType() });
  }, [input, valid]);

  const update = <Key extends keyof VatExemptionInput>(key: Key, value: VatExemptionInput[Key]) =>
    setInput((current) => ({ ...current, [key]: value }));
  /** Last year's own turnover comes with the year: this year's estimate would answer for the wrong one. */
  const checkPreviousYear = (year: number) => {
    setInput((current) => ({ ...current, year, currentTurnover: current.previousTurnover }));
    document.getElementById("vatExemption-currentTurnover")?.focus();
  };
  const money = (cents: number) => formatMoney(locale, cents / 100, { decimals: 0 });
  const date = (iso: string) => new Intl.DateTimeFormat(toIntlLocale(locale), { dateStyle: "long", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
  const values = {
    year: String(input.year),
    previous: String(input.year - 1),
    next: String(input.year + 1),
    threshold: money(VAT_EXEMPTION.thresholdCents),
    ceiling: money(VAT_EXEMPTION.ceilingCents),
    days: String(VAT_EXEMPTION.declarationWorkingDays),
    optionYears: String(VAT_EXEMPTION.optionYears),
    months: String(VAT_EXEMPTION.restartMonths),
  };
  // A year that is over has no expected turnover left.
  const turnoverLabel = input.status === "normal" && month && `${input.year}-12` < month
    ? t(k("fields.previousTurnover"), { previous: values.year })
    : t(k(`fields.currentTurnover.${input.status}`), values);
  const error = (field: string) => errors[field] ? t(k(`errors.${errors[field]}`)) : undefined;
  const checkboxes = ["domiciledInPortugal", "exports",
    ...(input.status === "normal" ? ["optedWithinFiveYears"] as const : []),
    ...(input.status === "starting" ? ["restartedWithin12Months", "ceasedLastYearOverThreshold"] as const : []),
  ] as const;
  const verdictStatus = result ? VERDICT_STATUS[result.verdict] : "unknown";
  const VerdictIcon = verdictStatus === "unknown" ? CircleHelp : STATUS_STYLE[verdictStatus].Icon;
  const verdictClass = verdictStatus === "unknown" ? "text-muted-foreground" : STATUS_STYLE[verdictStatus].className;

  return (
    <CalculatorLayout>
      <div className="space-y-6 rounded-card border border-border bg-background p-6">
        <div className="space-y-2">
          <p id="vatExemption-status-label" className="text-sm font-medium text-foreground">{t(k("fields.status"))}</p>
          <ToggleGroup ariaLabelledBy="vatExemption-status-label" value={input.status}
            options={VAT_STATUSES.map((status) => ({ value: status, label: t(k(`statuses.${status}`)) }))}
            onChange={(status) => update("status", status)} />
        </div>
        <div className="space-y-2">
          <p id="vatExemption-year-label" className="text-sm font-medium text-foreground">{t(k("fields.year"))}</p>
          <ToggleGroup ariaLabelledBy="vatExemption-year-label" value={input.year} mono size="sm"
            options={VAT_EXEMPTION.years.map((year) => ({ value: year, label: String(year) }))}
            onChange={(year) => update("year", year)} />
        </div>
        {januarySwitch && (
          <div role="note" className="space-y-3 rounded-lg border border-warning-text/30 bg-warning/10 px-4 py-3 text-sm text-foreground">
            <p>{t(k("januarySwitch.text"), { ...values, deadline: date(januarySwitch.closes) })}</p>
            <button type="button" onClick={() => checkPreviousYear(januarySwitch.previousYear)}
              className="inline-flex h-10 items-center rounded-md border border-input bg-secondary px-4 text-sm font-medium text-secondary-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.98] motion-reduce:active:scale-100">
              {t(k("januarySwitch.action"), values)}
            </button>
          </div>
        )}
        <div className="grid gap-4 border-t border-border pt-5">
          {input.status === "exempt" && (
            <CalculatorInput id="vatExemption-previousTurnover" label={t(k("fields.previousTurnover"), values)}
              value={input.previousTurnover} onChange={(value) => update("previousTurnover", value)}
              prefix="€" min={0} max={VAT_EXEMPTION.maxAmount} kind="amount" step={100} error={error("previousTurnover")} />
          )}
          <CalculatorInput id="vatExemption-currentTurnover" label={turnoverLabel}
            value={input.currentTurnover} onChange={(value) => update("currentTurnover", value)}
            prefix="€" min={0} max={VAT_EXEMPTION.maxAmount} kind="amount" step={100} error={error("currentTurnover")} />
        </div>
        <fieldset className="space-y-3 border-t border-border pt-5">
          <legend className="mb-3 text-sm font-medium text-foreground">{t(k("circumstances.title"))}</legend>
          {checkboxes.map((field) => (
            <CheckboxField key={field} id={`vatExemption-${field}`} label={t(k(`circumstances.${field}`), values)}
              checked={input[field]} onChange={(checked) => update(field, checked)} />
          ))}
        </fieldset>
      </div>

      <div className="min-w-0 space-y-6 rounded-card border border-border bg-background p-6">
        {result ? <>
          <div className="flex items-start gap-3">
            <VerdictIcon aria-hidden="true" className={`mt-1 h-5 w-5 shrink-0 ${verdictClass}`} />
            <div>
              <h2 id="vatExemption-verdict" className="text-xl font-semibold text-foreground">{t(k(`verdicts.${result.verdict}.title`), values)}</h2>
              <p className="mt-1 text-sm text-muted-foreground">{t(k(`verdicts.${result.verdict}.body`), values)}</p>
            </div>
          </div>

          <CalculatorResult items={[
            { label: t(k("result.thisYear"), values), value: t(k(`result.thisYearValues.${result.thisYear}`)), text: true, id: "vatExemption-thisYear" },
            { label: t(k("result.nextYear"), values), value: t(k(`result.nextYearValues.${result.nextYear}`)), text: true, id: "vatExemption-nextYear" },
            ...(input.status === "normal" ? [] : [
              { label: t(k("result.headroomThreshold"), values), value: money(result.headroomThresholdCents), id: "vatExemption-headroomThreshold" },
              ...(input.status === "exempt" ? [{ label: t(k("result.headroomCeiling"), values), value: money(result.headroomCeilingCents), id: "vatExemption-headroomCeiling" }] : []),
            ]),
          ]} />

          {result.steps.length > 0 && (
            <section aria-labelledby="vatExemption-steps-title">
              <h3 id="vatExemption-steps-title" className="text-base font-semibold text-foreground">{t(k("result.stepsTitle"))}</h3>
              <ol className="mt-3 space-y-3">
                {result.steps.map((step) => (
                  <li key={step.id} className="flex items-start gap-3 border-t border-border pt-3 first:border-t-0 first:pt-0">
                    <CalendarClock aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                    <p className="text-sm text-foreground">
                      {step.date && <span className="font-medium">{date(step.date)} · </span>}
                      {t(k(`steps.${step.id}`), values)}
                    </p>
                  </li>
                ))}
              </ol>
            </section>
          )}

          <section aria-labelledby="vatExemption-conditions-title">
            <h3 id="vatExemption-conditions-title" className="text-base font-semibold text-foreground">{t(k("result.conditionsTitle"))}</h3>
            <ul className="mt-3 space-y-3">
              {result.conditions.map((condition) => {
                const style = STATUS_STYLE[condition.status];
                return (
                  <li key={condition.id} id={`vatExemption-condition-${condition.id}`}
                    className="flex items-start gap-3 border-t border-border pt-3 first:border-t-0 first:pt-0">
                    <style.Icon aria-hidden="true" className={`mt-0.5 h-4 w-4 shrink-0 ${style.className}`} />
                    <p className="text-sm text-foreground">{t(k(`conditions.${condition.id}.${condition.status}`), values)}</p>
                  </li>
                );
              })}
            </ul>
          </section>

          <FieldMessage>{t(k("result.scope"), values)}</FieldMessage>
          <ResultSaveCard />
          <CalculatorNextSteps routeId="toolVatExemption" />
        </> : <p role="alert" className="text-sm text-muted-foreground">{t(k("errors.summary"))}</p>}
        <p className="sr-only" aria-live="polite" aria-atomic="true">{result ? t(k(`verdicts.${result.verdict}.title`), values) : ""}</p>
      </div>
    </CalculatorLayout>
  );
}
