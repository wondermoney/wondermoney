import { useEffect, useRef, useState } from "react";
import ResultSaveCard from "./ResultSaveCard";
import CalculatorInput from "./CalculatorInput";
import CalculatorLayout from "./CalculatorLayout";
import CalculatorNextSteps from "./CalculatorNextSteps";
import CalculatorResult from "./CalculatorResult";
import {
  ALLOWANCE_EXAMPLE,
  ALLOWANCE_YEAR,
  HOLIDAY_ALLOWANCE_EXAMPLE,
  computeAllowance,
  computeAllowancePair,
  type AllowanceKind,
  type AllowancePaymentMode,
} from "@/lib/calculators/allowance";
import {
  HOLDER_STATUSES,
  PAYROLL_LIMITS,
  PAYROLL_REGIONS,
  type HolderStatus,
  type PayrollRegion,
} from "@/lib/calculators/payroll";
import { buildAllowanceGoalHandoff } from "@/lib/calculatorHandoff";
import { getPageType, pushGtmEvent } from "@/lib/gtm";
import type { Lang } from "@/lib/i18nLocale";
import { formatMoney, numberFormatter } from "@/lib/numberFormat";
import { ReactTranslationsProvider, useTranslations } from "@/lib/reactTranslations";
import { DateField } from "@/components/ui/dateField";
import { SelectField } from "@/components/ui/selectField";

// Labels shared with the net salary page live under tools.netSalary; the rest under tools.allowance.
const a = (key: string) => `tools.allowance.${key}`;
const n = (key: string) => `tools.netSalary.${key}`;
// Each allowance keeps its own page namespace; the annual view's copy lives in the namespace of
// the page that shows it.
const allowance = (kind: AllowanceKind, key: string) => `tools.${kind}Allowance.${key}`;
/** The two allowances in the order they fall in the year. */
const ALLOWANCE_ORDER: ReadonlyArray<AllowanceKind> = ["holiday", "christmas"];
const TOOL_BY_KIND = { christmas: "christmas_allowance", holiday: "holiday_allowance" } as const;

export default function AllowanceCalculatorComp({ locale, kind }: { locale: Lang; kind: AllowanceKind }) {
  return (
    <ReactTranslationsProvider locale={locale}>
      <AllowanceCalculator kind={kind} />
    </ReactTranslationsProvider>
  );
}

function AllowanceCalculator({ kind }: { kind: AllowanceKind }) {
  const { t, locale } = useTranslations();
  const example = kind === "christmas" ? ALLOWANCE_EXAMPLE : HOLIDAY_ALLOWANCE_EXAMPLE;
  const [input, setInput] = useState(example);
  const used = useRef(false);
  const calculation = computeAllowance(input);
  const valid = calculation.ok;
  const errors = calculation.ok ? {} : calculation.errors;
  const result = calculation.ok ? calculation.result : null;

  useEffect(() => {
    if (input === example || !valid || used.current) return;
    used.current = true;
    // Metadata only: never the salary, the situation, the dates or the result.
    pushGtmEvent({ event: "tool_used", tool: TOOL_BY_KIND[kind], page_type: getPageType() });
  }, [input, valid, example, kind]);

  const money = (cents: number) => formatMoney(locale, cents / 100, { decimals: 2 });
  const update = <K extends keyof typeof input>(key: K, value: (typeof input)[K]) =>
    setInput((current) => ({ ...current, [key]: value }));
  // The same inputs, both allowances: the annual view adds the two single-allowance results up.
  const annualCalculation = computeAllowancePair(input);
  const annual = annualCalculation.ok ? annualCalculation.result : null;
  const monthlyLabel = annual?.monthlyFromTwelfths
    ? t(a("result.netTwelfth"))
    : t(allowance(kind, "annual.monthlyLumpSum"));
  const err = (field: keyof typeof errors, params?: Record<string, string>) => {
    const code = errors[field];
    if (!code) return undefined;
    const ns = code === "invalidDate" || code === "afterYear" ? a("errors") : n("errors");
    return t(`${ns}.${code}`, params);
  };
  const startDateError = err("startDate", { year: String(ALLOWANCE_YEAR) });
  const percent = result ? `${numberFormatter(locale, { maximumFractionDigits: 1 }).format(result.proportionBp / 100)}%` : "";

  return (
    <CalculatorLayout>
      <div className="space-y-5 rounded-card border border-border bg-background p-6">
        <CalculatorInput
          id={`${kind}Allowance-gross`}
          label={t(n("fields.grossMonthly"))}
          value={input.grossMonthly}
          onChange={(value) => update("grossMonthly", value)}
          min={0}
          kind="amount"
          max={PAYROLL_LIMITS.grossMonthly}
          prefix="€"
          helpText={t(a("help.gross"))}
          error={err("grossMonthly", { max: formatMoney(locale, PAYROLL_LIMITS.grossMonthly, { decimals: 0 }) })}
        />
        <SelectField<PayrollRegion>
          id={`${kind}Allowance-region`}
          label={t(n("fields.region"))}
          value={input.region}
          options={PAYROLL_REGIONS.map((value) => ({ value, label: t(n(`regions.${value}`)) }))}
          onChange={(value) => update("region", value)}
        />
        <SelectField<HolderStatus>
          id={`${kind}Allowance-status`}
          label={t(n("fields.status"))}
          value={input.status}
          options={HOLDER_STATUSES.map((value) => ({ value, label: t(n(`statuses.${value}`)) }))}
          onChange={(value) => update("status", value)}
          help={t(n("help.status"))}
        />
        <CalculatorInput
          id={`${kind}Allowance-dependants`}
          label={t(n("fields.dependants"))}
          value={input.dependants}
          onChange={(value) => update("dependants", value)}
          min={0}
          max={PAYROLL_LIMITS.dependants}
          error={err("dependants", { max: String(PAYROLL_LIMITS.dependants) })}
        />
        <SelectField<AllowancePaymentMode>
          id={`${kind}Allowance-mode`}
          label={t(a("fields.mode"))}
          value={input.mode}
          options={(["lumpSum", "twelfths"] as const).map((value) => ({ value, label: t(a(`modes.${value}`)) }))}
          onChange={(value) => update("mode", value)}
          help={t(a("help.mode"))}
        />
        <DateField
          id={`${kind}Allowance-start`}
          label={t(a("fields.startDate"))}
          value={input.startDate}
          onChange={(value) => update("startDate", value)}
          error={startDateError}
          help={t(a(`help.startDate.${kind}`), { year: String(ALLOWANCE_YEAR) })}
        />
      </div>
      <div className="space-y-5 rounded-card border border-border bg-background p-6 lg:sticky lg:top-24">
        <div aria-live="polite">
          {result ? (
            <CalculatorResult
              items={[
                {
                  label: t(a(result.twelfth ? "result.netTwelfth" : "result.netAllowance")),
                  value: money(result.twelfth ? result.twelfth.netCents : result.total.netCents),
                  highlight: true,
                },
                { label: t(a("result.gross")), value: money(result.total.grossCents) },
                { label: t(a("result.withholding")), value: `−${money(result.total.withholdingCents)}` },
                { label: t(a("result.socialSecurity")), value: `−${money(result.total.socialSecurityCents)}` },
                ...(result.twelfth
                  ? [
                      { label: t(a("result.net")), value: money(result.total.netCents) },
                      { label: t(a("result.twelfthGross")), value: money(result.twelfth.grossCents) },
                      { label: t(a("result.twelfthCount")), value: String(result.twelfth.payments) },
                    ]
                  : []),
              ]}
            />
          ) : (
            <p className="text-sm text-muted-foreground">{t(a("errors.summary"))}</p>
          )}
        </div>
        {result && (
          <>
            <p className="text-sm text-muted-foreground">
              {kind === "holiday" && result.holidayDays !== null
                ? t(a("result.holidayDays"), { days: String(result.holidayDays), percent })
                : t(a("result.proportion"), { percent })}
            </p>
            {result.total.grossCents === 0 && (
              <p className="rounded-md bg-muted p-3 text-sm text-muted-foreground">{t(a("result.noAllowanceYet"))}</p>
            )}
            {result.twelfth && result.twelfth.withholdingCents === 0 && result.total.grossCents > 0 && (
              <p className="rounded-md bg-muted p-3 text-sm text-muted-foreground">{t(a("result.noWithholdingOnTwelfth"))}</p>
            )}
            {/* Above the year's two allowances: it saves this one's net (and its twelfth), not their combined total. */}
            <ResultSaveCard handoff={buildAllowanceGoalHandoff(locale, kind, result)} topic="savings" />
            <p className="rounded-md bg-muted p-3 text-sm text-muted-foreground">{t(n("result.notFinalTax"))}</p>
          </>
        )}
        {annual && (
          <div className="border-t border-border pt-5" id={`${kind}Allowance-annual`}>
            <h2 className="mb-2 text-lg font-semibold">{t(allowance(kind, "annual.title"))}</h2>
            <p className="mb-3 text-sm text-muted-foreground">{t(allowance(kind, "annual.intro"))}</p>
            <CalculatorResult
              items={[
                // In the order they fall in the year, whichever page shows the pair.
                ...ALLOWANCE_ORDER.map((each) => ({
                  label: t(allowance(each, "shortName")),
                  value: money(annual[each].total.netCents),
                  id: `${kind}Allowance-annual-${each}`,
                })),
                {
                  label: t(allowance(kind, "annual.combined")),
                  value: money(annual.combined.netCents),
                  highlight: true,
                  id: `${kind}Allowance-annual-total`,
                },
                { label: monthlyLabel, value: money(annual.monthlyCents), id: `${kind}Allowance-annual-monthly` },
              ]}
            />
            <p className="mt-2 text-sm text-muted-foreground">{t(allowance(kind, "annual.monthlyHelp"))}</p>
            <p className="mt-2 rounded-md bg-muted p-3 text-sm text-muted-foreground">{t(allowance(kind, "annual.reconcileNote"))}</p>
          </div>
        )}
        {result && (
          <CalculatorNextSteps routeId={kind === "christmas" ? "toolChristmasAllowance" : "toolHolidayAllowance"} />
        )}
      </div>
    </CalculatorLayout>
  );
}
