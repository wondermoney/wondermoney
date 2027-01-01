import { useEffect, useRef, useState } from "react";
import CalculatorInput from "./CalculatorInput";
import ResultSaveCard from "./ResultSaveCard";
import CalculatorLayout from "./CalculatorLayout";
import CalculatorNextSteps from "./CalculatorNextSteps";
import CalculatorPrintSummary, { type PrintSummaryContent } from "./CalculatorPrintSummary";
import CalculatorResult from "./CalculatorResult";
import { rentUpdateSources } from "./calculatorSources";
import { buildRentUpdateBudgetHandoff } from "@/lib/calculatorHandoff";
import { Checkbox } from "@/components/ui/checkbox";
import { FieldMessage } from "@/components/ui/fieldMessage";
import { SelectField } from "@/components/ui/selectField";
import {
  EARLIEST_LAST_UPDATE_YEAR,
  RENT_PERIODICITIES,
  RENT_TENANT_TYPES,
  RENT_UPDATE_EXAMPLE,
  RENT_UPDATE_INPUT_LIMITS,
  RENT_UPDATE_LIMITS_2026,
  RENT_UPDATE_MODES,
  SUPPORTED_RENT_UPDATE_YEARS,
  computeRentUpdate,
  type RentPeriodicity,
  type RentTenantType,
  type RentUpdateInput,
  type RentUpdateMode,
} from "@/lib/calculators/rentUpdate";
import { getPageType, pushGtmEvent } from "@/lib/gtm";
import type { Lang } from "@/lib/i18nLocale";
import { formatMoney, formatNumber, formatPercent } from "@/lib/numberFormat";
import { ReactTranslationsProvider, useTranslations } from "@/lib/reactTranslations";

const k = (key: string) => `tools.rentUpdate.${key}`;

/** The years the last-update field offers: before the series' first coefficient up to the last year. */
const LAST_UPDATE_YEARS = Array.from(
  { length: SUPPORTED_RENT_UPDATE_YEARS[0] - EARLIEST_LAST_UPDATE_YEAR + 1 },
  (_, index) => SUPPORTED_RENT_UPDATE_YEARS[0] - index,
);

export default function RentUpdateCalculatorComp({ locale }: { locale: Lang }) {
  return (
    <ReactTranslationsProvider locale={locale}>
      <RentUpdateCalculator />
    </ReactTranslationsProvider>
  );
}

function RentUpdateCalculator() {
  const { t, locale } = useTranslations();
  const [input, setInput] = useState<RentUpdateInput>(RENT_UPDATE_EXAMPLE);
  const used = useRef(false);
  const calculation = computeRentUpdate(input);
  const valid = calculation.ok;
  const errors = calculation.ok ? {} : calculation.errors;
  const result = calculation.ok ? calculation.result : null;

  useEffect(() => {
    if (input === RENT_UPDATE_EXAMPLE || !valid || used.current) return;
    used.current = true;
    // Metadata only: never the rent, the property or the result.
    pushGtmEvent({ event: "tool_used", tool: "rent_update", page_type: getPageType() });
  }, [input, valid]);

  const money = (cents: number) => formatMoney(locale, cents / 100, { decimals: 2 });
  const change = (cents: number) => formatMoney(locale, cents / 100, { decimals: 2, sign: "always" });
  const percent = (basisPoints: number) => formatPercent(locale, basisPoints / 100, { decimals: 2, sign: "always" });
  const coefficient = (basisPoints: number) => formatNumber(locale, 1 + basisPoints / 10_000, 4);
  const update = <K extends keyof RentUpdateInput>(key: K, value: RentUpdateInput[K]) =>
    setInput((current) => ({ ...current, [key]: value }));
  const err = (field: keyof typeof errors, params?: Record<string, string>) =>
    errors[field] ? t(k(`errors.${errors[field]}`), params) : undefined;

  const single = result?.applied.length === 1;
  const period = result ? t(k(`periodUnits.${result.periodicity}`)) : "";
  const values = { period, year: String(result?.year ?? input.year) };

  /** The result ledger, shown in the result panel and printed in the summary. */
  const resultItems = result
    ? [
        { label: t(k("result.newRent"), values), value: money(result.newRentCents), highlight: true },
        ...(single
          ? [
              {
                label: t(k("result.coefficient"), values),
                value: coefficient(result.applied[0].rateBp),
                id: "rentUpdate-coefficient",
              },
              { label: t(k("result.change")), value: percent(result.applied[0].rateBp) },
            ]
          : [
              { label: t(k("result.multiplier")), value: formatNumber(locale, result.multiplier, 6), id: "rentUpdate-multiplier" },
              { label: t(k("result.accumulatedChange")), value: percent(result.changeBp) },
            ]),
        ...(result.periodicity === "monthly"
          ? []
          : [{ label: t(k("result.monthlyRent")), value: money(result.monthlyRentCents) }]),
        { label: t(k("result.increase"), values), value: change(result.increaseCents) },
        { label: t(k("result.annualIncrease")), value: change(result.annualIncreaseCents) },
        { label: t(k("result.annualCost")), value: money(result.annualCostCents) },
        ...(result.withholding && !result.withholding.dispensed
          ? [
              { label: t(k("result.withholdingRate")), value: percent(result.withholding.rateBp) },
              {
                label: t(k("result.withholdingAmount"), values),
                value: `−${money(result.withholding.amountCents)}`,
              },
              { label: t(k("result.netRent"), values), value: money(result.withholding.netCents) },
            ]
          : []),
        ...(single ? [{ label: t(k("result.act")), value: result.applied[0].act, text: true }] : []),
      ]
    : [];

  /** The panel's notes under the ledger, also printed in the summary. */
  const dispensedNote = result?.withholding?.dispensed
    ? t(k("result.withholdingDispensed"), {
        threshold: money(RENT_UPDATE_LIMITS_2026.withholdingDispensationUnderCents),
        amount: money(result.withholding.rateAmountCents),
      })
    : null;
  const moderateNote =
    result?.withholding && input.tenant === "companyModerate"
      ? result.withholding.aboveModerateLimit
        ? t(k("result.moderateAboveLimit"), {
            limit: money(result.withholding.moderateLimitCents),
            rate: percent(result.withholding.rateBp),
          })
        : t(k(result.withholding.moderateRateRevoked ? "result.moderateRevoked" : "result.moderateUntil2026"))
      : null;
  const oldRentNote = result?.oldRent
    ? `${t(k("result.oldRentReference"), { reference: money(result.oldRent.referenceCents) })} ${
        result.oldRent.belowReference
          ? t(k("result.oldRentBelow"), {
              rent: money(result.oldRent.rentInForceCents),
              compensation: money(result.oldRent.compensationCents),
            })
          : t(k("result.oldRentAbove"), { rent: money(result.oldRent.rentInForceCents) })
      }`
    : null;
  const resultNotes = [dispensedNote, moderateNote, t(k("result.rounding")), oldRentNote, t(k("result.coverage"), values)].filter(
    (note): note is string => note !== null,
  );

  const printSummary = ((): PrintSummaryContent | null => {
    if (!result) return null;
    const euros = (value: number) => formatMoney(locale, Number.isFinite(value) ? value : 0, { decimals: 2 });
    const yesNo = (value: boolean) => t(`tools.printSummary.${value ? "yes" : "no"}`);
    return {
      title: t(k("title")),
      // The coefficients, the minimum wage and the withholding rules were all read on this day.
      reviewed: [{ date: RENT_UPDATE_LIMITS_2026.reviewed }],
      inputs: [
        {
          rows: [
            { label: t(k("fields.rent")), value: euros(input.rent) },
            { label: t(k("fields.periodicity")), value: t(k(`periodicities.${input.periodicity}`)) },
            { label: t(k("fields.mode")), value: t(k(`modeOptions.${input.mode}`)) },
            ...(input.mode === "accumulated"
              ? [{ label: t(k("fields.lastUpdateYear")), value: String(input.lastUpdateYear) }]
              : []),
            { label: t(k("fields.year")), value: String(input.year) },
            { label: t(k("fields.tenant")), value: t(k(`tenantOptions.${input.tenant}`)) },
            { label: t(k("fields.pre1990")), value: yesNo(input.pre1990) },
            ...(input.pre1990 ? [{ label: t(k("fields.vpt")), value: euros(input.vpt) }] : []),
          ],
        },
      ],
      results: [
        {
          rows: resultItems.map(({ label, value, highlight }) => ({ label, value, total: highlight })),
          notes: resultNotes,
        },
        ...(result.accumulation
          ? [
              {
                title: t(k("result.yearsTitle")),
                rows: result.applied.map((entry) => ({
                  label: `${entry.year} · ${entry.act}`,
                  value: coefficient(entry.rateBp),
                })),
                notes: result.accumulation.overThreeYears ? [t(k("result.overThreeYears"))] : [],
              },
            ]
          : []),
      ],
      sources: rentUpdateSources(t),
    };
  })();

  return (
    <CalculatorLayout>
      <div className="space-y-5 rounded-card border border-border bg-background p-6">
        <CalculatorInput
          id="rentUpdate-rent"
          label={t(k("fields.rent"))}
          value={input.rent}
          onChange={(value) => update("rent", value)}
          min={0}
          max={RENT_UPDATE_INPUT_LIMITS.rent}
          kind="amount"
          step={0.01}
          prefix="€"
          helpText={t(k("help.rent"))}
          error={err("rent", { max: formatMoney(locale, RENT_UPDATE_INPUT_LIMITS.rent, { decimals: 0 }) })}
        />
        <SelectField<RentPeriodicity>
          id="rentUpdate-periodicity"
          label={t(k("fields.periodicity"))}
          value={input.periodicity}
          options={RENT_PERIODICITIES.map((value) => ({ value, label: t(k(`periodicities.${value}`)) }))}
          onChange={(value) => update("periodicity", value)}
          help={t(k("help.periodicity"))}
        />
        <SelectField<RentUpdateMode>
          id="rentUpdate-mode"
          label={t(k("fields.mode"))}
          value={input.mode}
          options={RENT_UPDATE_MODES.map((value) => ({ value, label: t(k(`modeOptions.${value}`)) }))}
          onChange={(value) => update("mode", value)}
          help={t(k("help.mode"))}
        />
        {input.mode === "accumulated" && (
          <SelectField<string>
            id="rentUpdate-lastUpdateYear"
            label={t(k("fields.lastUpdateYear"))}
            value={String(input.lastUpdateYear)}
            options={LAST_UPDATE_YEARS.map((year) => ({ value: String(year), label: String(year) }))}
            onChange={(value) => update("lastUpdateYear", Number(value))}
            help={t(k("help.lastUpdateYear"))}
          />
        )}
        <SelectField<string>
          id="rentUpdate-year"
          label={t(k("fields.year"))}
          value={String(input.year)}
          options={SUPPORTED_RENT_UPDATE_YEARS.map((year) => ({ value: String(year), label: String(year) }))}
          onChange={(value) => update("year", Number(value))}
          help={t(k("help.year"))}
        />
        {err("lastUpdateYear") && <FieldMessage tone="error">{err("lastUpdateYear")}</FieldMessage>}
        <SelectField<RentTenantType>
          id="rentUpdate-tenant"
          label={t(k("fields.tenant"))}
          value={input.tenant}
          options={RENT_TENANT_TYPES.map((value) => ({ value, label: t(k(`tenantOptions.${value}`)) }))}
          onChange={(value) => update("tenant", value)}
          help={t(k("help.tenant"))}
        />
        <fieldset className="rounded-md bg-muted p-4">
          <legend className="float-left w-full text-sm font-semibold text-foreground">{t(k("capsSection.title"))}</legend>
          <div className="clear-left space-y-4 pt-3">
            <p className="text-sm text-muted-foreground">{t(k("capsSection.note"))}</p>
            <label className="flex cursor-pointer items-start gap-3 text-sm font-medium text-foreground">
              <Checkbox
                id="rentUpdate-pre1990"
                checked={input.pre1990}
                onChange={(event) => update("pre1990", event.target.checked)}
                className="mt-1"
              />
              <span>{t(k("fields.pre1990"))}</span>
            </label>
            <p className="text-xs text-muted-foreground">{t(k("help.pre1990"))}</p>
            {input.pre1990 && (
              <CalculatorInput
                id="rentUpdate-vpt"
                label={t(k("fields.vpt"))}
                value={input.vpt}
                onChange={(value) => update("vpt", value)}
                min={0}
                max={RENT_UPDATE_INPUT_LIMITS.vpt}
                kind="amount"
                step={1}
                prefix="€"
                helpText={t(k("help.vpt"))}
                error={err("vpt", { max: formatMoney(locale, RENT_UPDATE_INPUT_LIMITS.vpt, { decimals: 0 }) })}
              />
            )}
          </div>
        </fieldset>
      </div>
      <div className="space-y-5 rounded-card border border-border bg-background p-6 lg:sticky lg:top-24">
        <div aria-live="polite">
          {result ? (
            <CalculatorResult items={resultItems} />
          ) : (
            <p className="text-sm text-muted-foreground">{t(k("errors.summary"))}</p>
          )}
        </div>
        {result && (
          <>
            <ResultSaveCard
              topic="budget"
              handoff={buildRentUpdateBudgetHandoff(locale, {
                monthlyRentCents: result.monthlyRentCents,
              })}
            />
            {result.accumulation && (
              <div id="rentUpdate-years" className="rounded-md bg-muted p-3 text-sm text-muted-foreground">
                <p className="font-medium text-foreground">{t(k("result.yearsTitle"))}</p>
                <ul className="mt-1 space-y-0.5">
                  {result.applied.map((entry) => (
                    <li key={entry.year} id={`rentUpdate-year-${entry.year}`}>
                      <span className="font-mono">{coefficient(entry.rateBp)}</span> · {entry.year} · {entry.act}
                    </li>
                  ))}
                </ul>
                {result.accumulation.overThreeYears && <p className="mt-2">{t(k("result.overThreeYears"))}</p>}
              </div>
            )}
            {dispensedNote && (
              <p id="rentUpdate-dispensation" className="rounded-md bg-muted p-3 text-sm text-muted-foreground">
                {dispensedNote}
              </p>
            )}
            {moderateNote && (
              <p id="rentUpdate-moderate" className="rounded-md bg-muted p-3 text-sm text-muted-foreground">
                {moderateNote}
              </p>
            )}
            <p className="rounded-md bg-muted p-3 text-sm text-muted-foreground">{t(k("result.rounding"))}</p>
            {oldRentNote && (
              <p id="rentUpdate-oldRent" className="rounded-md bg-muted p-3 text-sm text-muted-foreground">
                {oldRentNote}
              </p>
            )}
            <p className="text-sm text-muted-foreground">{t(k("result.coverage"), values)}</p>
            <CalculatorNextSteps routeId="toolRentUpdate" />
          </>
        )}
      </div>
      {printSummary && <CalculatorPrintSummary routeId="toolRentUpdate" {...printSummary} />}
    </CalculatorLayout>
  );
}
