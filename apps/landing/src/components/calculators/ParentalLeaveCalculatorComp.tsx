import { useEffect, useRef, useState } from "react";
import CalculatorInput from "./CalculatorInput";
import CalculatorLayout from "./CalculatorLayout";
import CalculatorResult from "./CalculatorResult";
import ResultSaveCard from "./ResultSaveCard";
import { RadioGroup } from "@/components/ui/radioGroup";
import { SelectField } from "@/components/ui/selectField";
import {
  PARENTAL_LEAVE_ARRANGEMENTS,
  PARENTAL_LEAVE_EXAMPLE,
  PARENTAL_LEAVE_FLEXIBILITIES,
  PARENTAL_LEAVE_INPUT_LIMITS,
  PARENTAL_LEAVE_REGIMES,
  PARENTAL_LEAVE_RULES,
  PARENTAL_LEAVE_YEARS,
  computeParentalLeave,
  findParentalLeaveArrangement,
  matchingParentalLeaveArrangement,
  partTimeAvailableFor,
  type ParentalLeaveArrangementId,
  type ParentalLeaveFlexibility,
  type ParentalLeaveInput,
  type ParentalLeaveRegime,
} from "@/lib/calculators/parentalLeave";
import { getPageType, pushGtmEvent } from "@/lib/gtm";
import type { Lang } from "@/lib/i18nLocale";
import { formatMoney, formatPercent } from "@/lib/numberFormat";
import { ReactTranslationsProvider, useTranslations } from "@/lib/reactTranslations";

const k = (key: string) => `tools.parentalLeave.${key}`;

export default function ParentalLeaveCalculatorComp({ locale }: { locale: Lang }) {
  return (
    <ReactTranslationsProvider locale={locale}>
      <ParentalLeaveCalculator />
    </ReactTranslationsProvider>
  );
}

function ParentalLeaveCalculator() {
  const { t, locale } = useTranslations();
  const [input, setInput] = useState<ParentalLeaveInput>(PARENTAL_LEAVE_EXAMPLE);
  const used = useRef(false);
  const calculation = computeParentalLeave(input);
  const valid = calculation.ok;
  const errors = calculation.ok ? {} : calculation.errors;
  const result = calculation.ok ? calculation.result : null;
  const rules = PARENTAL_LEAVE_RULES[input.year];
  // Every arrangement that runs past day 120 (150 from 2027) — the days a multiple birth adds
  // included — may be taken with part-time work, so the option has to follow the children too.
  const fullTimeDays = { day: String(rules.partTimeFromDay - 1), from: String(rules.partTimeFromDay) };
  const partTimeAvailable = partTimeAvailableFor(
    findParentalLeaveArrangement(input.arrangement, input.year),
    input.children,
    input.year,
  );

  useEffect(() => {
    if (input === PARENTAL_LEAVE_EXAMPLE || !valid || used.current) return;
    used.current = true;
    // Metadata only: never the pay, the children or the result.
    pushGtmEvent({ event: "tool_used", tool: "parental_leave", page_type: getPageType() });
  }, [input, valid]);

  const money = (cents: number) => formatMoney(locale, cents / 100, { decimals: 2 });
  const whole = (cents: number) => formatMoney(locale, cents / 100, { decimals: 0 });
  const change = (cents: number) => formatMoney(locale, cents / 100, { decimals: 0, sign: "always" });
  const update = <K extends keyof ParentalLeaveInput>(key: K, value: ParentalLeaveInput[K]) =>
    setInput((current) => ({ ...current, [key]: value }));
  const err = (field: keyof typeof errors, params?: Record<string, string>) =>
    errors[field] ? t(k(`errors.${errors[field]}`), params) : undefined;
  const limits = PARENTAL_LEAVE_INPUT_LIMITS;
  const rate = (basisPoints: number) => formatPercent(locale, basisPoints / 100, { decimals: 0 });

  const parentFieldset = (parent: "mother" | "father") => {
    const regime = !rules.socialTier ? "general" : parent === "mother" ? input.motherRegime : input.fatherRegime;
    const referenceField = parent === "mother" ? "motherReference" : "fatherReference";
    const netField = parent === "mother" ? "motherNet" : "fatherNet";
    return (
      <fieldset className="space-y-4 rounded-md bg-muted p-4">
        <legend className="float-left w-full text-sm font-semibold text-foreground">
          {t(k(`parents.${parent}`))}
        </legend>
        <div className="clear-left space-y-4 pt-3">
          {rules.socialTier && (
            <SelectField<ParentalLeaveRegime>
              id={`parentalLeave-${parent}-regime`}
              label={t(k("fields.regime"))}
              value={regime}
              options={PARENTAL_LEAVE_REGIMES.map((value) => ({ value, label: t(k(`regimeOptions.${value}`)) }))}
              onChange={(value) =>
                update(parent === "mother" ? "motherRegime" : "fatherRegime", value)
              }
              help={t(k("help.regime"))}
            />
          )}
          {regime === "general" && (
            <CalculatorInput
              id={`parentalLeave-${parent}-reference`}
              label={t(k("fields.reference"))}
              value={parent === "mother" ? input.motherReference : input.fatherReference}
              onChange={(value) => update(referenceField, value)}
              min={0}
              max={limits.reference}
              kind="amount"
              step={0.01}
              prefix="€"
              helpText={t(k("help.reference"))}
              error={err(referenceField, {
                min: formatMoney(locale, 0.01, { decimals: 2 }),
                max: formatMoney(locale, limits.reference, { decimals: 0 }),
              })}
            />
          )}
          <CalculatorInput
            id={`parentalLeave-${parent}-net`}
            label={t(k("fields.net"))}
            value={parent === "mother" ? input.motherNet : input.fatherNet}
            onChange={(value) => update(netField, value)}
            min={0}
            max={limits.net}
            kind="amount"
            step={0.01}
            prefix="€"
            helpText={t(k("help.net"))}
            error={err(netField, {
              min: formatMoney(locale, 0.01, { decimals: 2 }),
              max: formatMoney(locale, limits.net, { decimals: 0 }),
            })}
          />
        </div>
      </fieldset>
    );
  };

  return (
    <CalculatorLayout>
      <div className="space-y-5 rounded-card border border-border bg-background p-6">
        <RadioGroup
          name="parentalLeave-year"
          legend={t(k("fields.year"))}
          value={String(input.year)}
          options={PARENTAL_LEAVE_YEARS.map((value) => ({ value: String(value), label: String(value) }))}
          onChange={(value) =>
            setInput((current) => {
              const year = PARENTAL_LEAVE_YEARS.find((entry) => String(entry) === value) ?? current.year;
              return {
                ...current,
                year,
                arrangement: matchingParentalLeaveArrangement(current.arrangement, current.year, year),
              };
            })
          }
          help={t(k("help.year"))}
        />
        <SelectField<ParentalLeaveArrangementId>
          id="parentalLeave-arrangement"
          label={t(k("fields.arrangement"))}
          value={input.arrangement}
          options={PARENTAL_LEAVE_ARRANGEMENTS[input.year].map((entry) => ({
            value: entry.id,
            label: t(k(`arrangementOptions.${entry.id}`), {
              days: String(entry.days),
              rate: rate(entry.rateBp),
            }),
          }))}
          onChange={(value) => update("arrangement", value)}
          help={t(k(`help.arrangement${input.year}`))}
        />
        <CalculatorInput
          id="parentalLeave-children"
          label={t(k("fields.children"))}
          value={input.children}
          onChange={(value) => update("children", value)}
          min={limits.childrenMin}
          max={limits.childrenMax}
          helpText={t(k("help.children"))}
          error={err("children", { min: String(limits.childrenMin), max: String(limits.childrenMax) })}
        />
        {partTimeAvailable && (
          <SelectField<ParentalLeaveFlexibility>
            id="parentalLeave-flexibility"
            label={t(k("fields.flexibility"), fullTimeDays)}
            value={input.flexibility}
            options={PARENTAL_LEAVE_FLEXIBILITIES.map((value) => ({
              value,
              label: t(k(`flexibilityOptions.${value}`), fullTimeDays),
            }))}
            onChange={(value) => update("flexibility", value)}
            help={t(k("help.flexibility"), fullTimeDays)}
          />
        )}
        {parentFieldset("mother")}
        {parentFieldset("father")}
        {!rules.socialTier && (
          <p id="parentalLeave-noContributions" className="text-xs text-muted-foreground">
            {t(k("help.noContributions"))}
          </p>
        )}
      </div>
      <div className="space-y-5 rounded-card border border-border bg-background p-6">
        <div id="parentalLeave-result" aria-live="polite">
          {result ? (
            <CalculatorResult
              items={[
                {
                  label: t(k("result.household")),
                  value: money(result.householdBenefitCents),
                  highlight: true,
                  id: "parentalLeave-household",
                },
                {
                  label: t(k("result.mother"), { days: String(result.mother.leaveDays) }),
                  value: money(result.mother.benefitCents),
                },
                {
                  label: t(k("result.father"), { days: String(result.father.leaveDays) }),
                  value: money(result.father.benefitCents),
                },
                { label: t(k("result.days")), value: t(k("result.daysValue"), { days: String(result.totalDays) }) },
                {
                  label: t(k("result.lowestChange"), { month: String(result.lowestChangeMonth) }),
                  value: change(result.lowestChangeCents),
                },
                { label: t(k("result.rate")), value: rate(result.arrangement.rateBp) },
              ]}
            />
          ) : (
            <p className="text-sm text-muted-foreground">{t(k("errors.summary"))}</p>
          )}
        </div>
        {result && (
          <>
            <div className="space-y-2">
              <p className="text-sm font-medium text-foreground">{t(k("result.tableTitle"))}</p>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left font-medium text-muted-foreground">
                      <th scope="col" className="pb-2 pr-3 font-medium">{t(k("result.tableMonth"))}</th>
                      <th scope="col" className="pb-2 pr-3 text-right font-medium">{t(k("parents.mother"))}</th>
                      <th scope="col" className="pb-2 pr-3 text-right font-medium">{t(k("parents.father"))}</th>
                      <th scope="col" className="pb-2 pr-3 text-right font-medium">{t(k("result.tableHousehold"))}</th>
                      <th scope="col" className="pb-2 text-right font-medium">{t(k("result.tableChange"))}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.months.map((row) => (
                      <tr key={row.month} id={`parentalLeave-month-${row.month}`} className="border-t border-border/70 align-top">
                        <th scope="row" className="py-1.5 pr-3 text-left font-normal text-foreground">
                          {t(k("result.monthLabel"), { month: String(row.month) })}
                          <span className="block text-muted-foreground">
                            {t(k("result.daysLabel"), { from: String(row.fromDay), to: String(row.toDay) })}
                          </span>
                        </th>
                        {[row.mother, row.father].map((parent, index) => (
                          <td key={index} className="py-1.5 pr-3 text-right font-mono tabular-nums">
                            {whole(parent.benefitCents)}
                            {parent.payCents > 0 && (
                              <span className="block text-muted-foreground">
                                {t(k("result.payLine"), { amount: whole(parent.payCents) })}
                              </span>
                            )}
                          </td>
                        ))}
                        <td className="py-1.5 pr-3 text-right font-mono tabular-nums">{whole(row.incomeCents)}</td>
                        <td className="py-1.5 text-right font-mono tabular-nums">{change(row.changeCents)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="text-xs text-muted-foreground">{t(k("result.tableNote"), { year: String(result.year) })}</p>
            </div>
            <ResultSaveCard topic="budget" />
            <div className="space-y-2 rounded-md bg-muted p-3 text-sm text-muted-foreground">
              <p id="parentalLeave-benefit">
                {t(k("result.benefitNote"), {
                  motherDaily: money(result.mother.arrangementDailyCents),
                  motherFullDaily: money(result.mother.fullDailyCents),
                  fatherDaily: money(result.father.fullDailyCents),
                  compulsory: String(result.fatherCompulsoryDays),
                  optional: String(result.fatherOptionalDays),
                })}
              </p>
              {(result.mother.arrangementDailyCents === result.minimumDailyCents ||
                result.father.fullDailyCents === result.minimumDailyCents) && (
                <p id="parentalLeave-floor">{t(k("result.floor"), { minimum: money(result.minimumDailyCents) })}</p>
              )}
              {result.socialDailyCents !== null && (result.mother.regime === "social" || result.father.regime === "social") && (
                <p id="parentalLeave-social">{t(k("result.social"), { amount: money(result.socialDailyCents) })}</p>
              )}
              {result.partTime && (
                <p id="parentalLeave-partTime">
                  {t(k("result.partTime"), {
                    days: String(result.partTimeWindowDays),
                    halfDays: String(result.partTimeWindowDays * 2),
                    day: String(result.fullTimeDays),
                  })}
                </p>
              )}
              {result.mother.leaveDays + result.father.leaveDays + result.mother.partTimeDays / 2 + result.father.partTimeDays / 2 >
                result.totalDays && (
                <p id="parentalLeave-days-overlap">
                  {t(k("result.daysOverlap"), {
                    compulsory: String(result.fatherCompulsoryDays),
                    optional: String(result.fatherOptionalDays),
                  })}
                </p>
              )}
              {result.children > 1 && (
                <p id="parentalLeave-multiple">
                  {t(k("result.multiple"), { days: String(result.multipleDays) })}
                </p>
              )}
              <p>{t(k("result.estimate"))}</p>
            </div>
          </>
        )}
      </div>
    </CalculatorLayout>
  );
}
