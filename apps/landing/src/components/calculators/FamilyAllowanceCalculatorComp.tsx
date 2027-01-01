import { useEffect, useRef, useState } from "react";
import { Plus, X } from "lucide-react";
import CalculatorInput from "./CalculatorInput";
import CalculatorLayout from "./CalculatorLayout";
import CalculatorResult from "./CalculatorResult";
import ResultSaveCard from "./ResultSaveCard";
import { Checkbox } from "@/components/ui/checkbox";
import { FieldMessage } from "@/components/ui/fieldMessage";
import { RadioGroup } from "@/components/ui/radioGroup";
import {
  FAMILY_ALLOWANCE_EXAMPLE,
  FAMILY_ALLOWANCE_LIMITS,
  FAMILY_ALLOWANCE_SITUATIONS,
  FAMILY_ALLOWANCE_TABLES,
  FAMILY_ALLOWANCE_YEARS,
  computeFamilyAllowance,
  incomeBasisOf,
  type FamilyAllowanceInput,
} from "@/lib/calculators/familyAllowance";
import { getPageType, pushGtmEvent } from "@/lib/gtm";
import type { Lang } from "@/lib/i18nLocale";
import { formatMoney, formatNumber } from "@/lib/numberFormat";
import { ReactTranslationsProvider, useTranslations } from "@/lib/reactTranslations";

const k = (key: string) => `tools.familyAllowance.${key}`;

/** One child in the form: `number` is its label's number ("Child 2") and stays with it. */
interface ChildEntry {
  number: number;
  ageMonths: number;
}

const INITIAL_CHILDREN: ChildEntry[] = FAMILY_ALLOWANCE_EXAMPLE.childrenMonths.map((ageMonths, index) => ({
  number: index + 1,
  ageMonths,
}));

/** The smallest number no child uses, so removing "Child 2" frees its label without renaming the rest. */
function nextNumber(children: readonly ChildEntry[]) {
  let number = 1;
  while (children.some((child) => child.number === number)) number += 1;
  return number;
}

export default function FamilyAllowanceCalculatorComp({ locale }: { locale: Lang }) {
  return (
    <ReactTranslationsProvider locale={locale}>
      <FamilyAllowanceCalculator />
    </ReactTranslationsProvider>
  );
}

function FamilyAllowanceCalculator() {
  const { t, locale } = useTranslations();
  const [year, setYear] = useState(FAMILY_ALLOWANCE_EXAMPLE.year);
  const [situation, setSituation] = useState(FAMILY_ALLOWANCE_EXAMPLE.situation);
  const [income, setIncome] = useState(FAMILY_ALLOWANCE_EXAMPLE.income);
  const [singleParent, setSingleParent] = useState(FAMILY_ALLOWANCE_EXAMPLE.singleParent);
  const [children, setChildren] = useState(INITIAL_CHILDREN);
  const [announcement, setAnnouncement] = useState("");
  const [pendingFocus, setPendingFocus] = useState<number | "add" | null>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const used = useRef(false);

  const table = FAMILY_ALLOWANCE_TABLES[year];
  const input: FamilyAllowanceInput = {
    year,
    situation,
    income,
    childrenMonths: children.map((child) => child.ageMonths),
    singleParent,
  };
  const calculation = computeFamilyAllowance(input);
  const result = calculation.ok ? calculation.result : null;
  const validation = calculation.ok ? null : calculation.validation;
  const untouched =
    year === FAMILY_ALLOWANCE_EXAMPLE.year &&
    situation === FAMILY_ALLOWANCE_EXAMPLE.situation &&
    income === FAMILY_ALLOWANCE_EXAMPLE.income &&
    singleParent === FAMILY_ALLOWANCE_EXAMPLE.singleParent &&
    children === INITIAL_CHILDREN;

  useEffect(() => {
    if (untouched || !result || used.current) return;
    used.current = true;
    // Metadata only: never the income, the children's ages or the amounts.
    pushGtmEvent({ event: "tool_used", tool: "family_allowance", page_type: getPageType() });
  }, [untouched, result]);

  useEffect(() => {
    if (pendingFocus === null) return;
    if (pendingFocus === "add") addButton.current?.focus();
    else document.getElementById(`familyAllowance-child-${pendingFocus}-age`)?.focus();
    setPendingFocus(null);
  }, [pendingFocus]);

  const money = (cents: number) => formatMoney(locale, cents / 100, { decimals: 2 });
  const labelOf = (child: ChildEntry) => t(k("children.label"), { n: String(child.number) });
  const ageError = (index: number) => {
    const code = validation?.ages[index];
    return code
      ? t(k(`errors.${code}`), { max: formatNumber(locale, FAMILY_ALLOWANCE_LIMITS.ageMonths) })
      : undefined;
  };

  const updateChild = (number: number, ageMonths: number) =>
    setChildren((current) => current.map((child) => (child.number === number ? { ...child, ageMonths } : child)));
  const addChild = () => {
    if (children.length >= FAMILY_ALLOWANCE_LIMITS.children) return;
    const number = nextNumber(children);
    setChildren([...children, { number, ageMonths: 24 }]);
    setAnnouncement("");
    setPendingFocus(number);
  };
  const removeChild = (child: ChildEntry) => {
    setChildren(children.filter((entry) => entry.number !== child.number));
    setAnnouncement(t(k("children.removed"), { name: labelOf(child) }));
    setPendingFocus("add");
  };

  return (
    <CalculatorLayout>
      <div className="space-y-5 rounded-card border border-border bg-background p-6">
        <RadioGroup
          name="familyAllowance-year"
          legend={t(k("fields.year"))}
          value={String(year)}
          options={FAMILY_ALLOWANCE_YEARS.map((value) => ({ value: String(value), label: String(value) }))}
          onChange={(value) =>
            setYear((current) => FAMILY_ALLOWANCE_YEARS.find((option) => String(option) === value) ?? current)
          }
        />
        <RadioGroup
          name="familyAllowance-situation"
          legend={t(k("fields.situation"))}
          value={situation}
          options={FAMILY_ALLOWANCE_SITUATIONS.map((value) => ({
            value,
            label: t(k(`situations.${value}`), { year: String(year) }),
          }))}
          onChange={setSituation}
        />
        <CalculatorInput
          id="familyAllowance-income"
          label={t(k("fields.income"), { year: String(incomeBasisOf(year, situation).incomeYear) })}
          value={income}
          onChange={setIncome}
          min={0}
          max={FAMILY_ALLOWANCE_LIMITS.income}
          kind="amount"
          step={1}
          prefix="€"
          helpText={t(k("help.income"))}
          error={
            validation?.income
              ? t(k(`errors.${validation.income}`), {
                  max: formatMoney(locale, FAMILY_ALLOWANCE_LIMITS.income, { decimals: 0 }),
                })
              : undefined
          }
        />

        <fieldset className="min-w-0 space-y-3">
          <legend className="mb-1 block text-sm font-medium text-foreground">{t(k("children.title"))}</legend>
          <div className="divide-y divide-border">
            {children.map((child, index) => (
              <div key={child.number} className={index > 0 ? "pt-4" : ""}>
                <div className="flex items-end gap-3 pb-4">
                  <div className="min-w-0 flex-1">
                    <CalculatorInput
                      id={`familyAllowance-child-${child.number}-age`}
                      label={t(k("children.ageLabel"), { name: labelOf(child) })}
                      value={child.ageMonths}
                      onChange={(value) => updateChild(child.number, value)}
                      min={0}
                      max={FAMILY_ALLOWANCE_LIMITS.ageMonths}
                      step={1}
                      suffix={t(k("children.ageUnit"))}
                      error={ageError(index)}
                    />
                  </div>
                  {children.length > 1 && (
                    <button
                      type="button"
                      onClick={() => removeChild(child)}
                      aria-label={t(k("children.remove"), { name: labelOf(child) })}
                      className="mb-0.5 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-input bg-secondary text-secondary-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.98] motion-reduce:active:scale-100"
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
          {children.length < FAMILY_ALLOWANCE_LIMITS.children ? (
            <button
              ref={addButton}
              type="button"
              onClick={addChild}
              className="inline-flex h-10 items-center gap-2 rounded-md border border-input bg-secondary px-4 text-sm font-medium text-secondary-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.98] motion-reduce:active:scale-100"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              {t(k("children.add"))}
            </button>
          ) : (
            <p className="text-sm text-muted-foreground">
              {t(k("children.max"), { max: String(FAMILY_ALLOWANCE_LIMITS.children) })}
            </p>
          )}
          <FieldMessage>{t(k("children.help"))}</FieldMessage>
          {validation?.children && <FieldMessage tone="error">{t(k(`errors.${validation.children}`))}</FieldMessage>}
        </fieldset>
        <p role="status" className="sr-only">{announcement}</p>

        <fieldset className="space-y-2 border-t border-border pt-5">
          <legend className="float-left w-full text-sm font-semibold text-foreground">{t(k("household.title"))}</legend>
          <div className="clear-left space-y-2 pt-3">
            <label className="flex cursor-pointer items-start gap-3 text-sm font-medium text-foreground">
              <Checkbox
                id="familyAllowance-singleParent"
                checked={singleParent}
                onChange={(event) => setSingleParent(event.target.checked)}
                className="mt-1"
              />
              <span>{t(k("fields.singleParent"))}</span>
            </label>
            <FieldMessage>{t(k("help.singleParent"))}</FieldMessage>
          </div>
        </fieldset>
      </div>

      <div className="space-y-5 rounded-card border border-border bg-background p-6 lg:sticky lg:top-24">
        {!result && <p className="text-sm text-muted-foreground">{t(k("errors.summary"))}</p>}
        {result && (
          <>
            <CalculatorResult
              items={[
                {
                  label: t(k("result.monthlyTotal")),
                  value: money(result.monthlyTotalCents),
                  highlight: true,
                  id: "familyAllowance-monthly",
                },
                {
                  label: t(k("result.band")),
                  value: result.withinBands
                    ? t(k("bands.value"), { band: String(result.band) })
                    : t(k("bands.none")),
                  text: true,
                  id: "familyAllowance-band",
                },
                {
                  label: t(k("result.referenceIncome")),
                  value: money(result.referenceIncomeCents),
                  id: "familyAllowance-reference",
                },
                {
                  label: t(k("result.annualTotal")),
                  value: money(result.annualTotalCents),
                  id: "familyAllowance-annual",
                },
              ]}
            />

            {result.withinBands ? (
              <div className="text-sm">
                <p className="font-medium text-foreground">{t(k("result.perChildTitle"))}</p>
                <ul className="mt-2 divide-y divide-border">
                  {children.map((child, index) => {
                    const entry = result.children[index];
                    return (
                      <li key={child.number} id={`familyAllowance-row-${child.number}`} className="py-2">
                        <div className="flex justify-between gap-4">
                          <span className="min-w-0 break-words text-muted-foreground">
                            {t(k("result.row"), {
                              name: labelOf(child),
                              age: formatNumber(locale, entry.ageMonths),
                              group: t(k(`groups.${entry.group}`)),
                            })}
                          </span>
                          <span className="font-mono font-semibold text-foreground">{money(entry.monthlyCents)}</span>
                        </div>
                        {entry.secondChildCents > 0 && (
                          <p className="mt-0.5 text-xs text-muted-foreground">
                            {t(k("result.rowSecondChild"), { amount: money(entry.secondChildCents) })}
                          </p>
                        )}
                        {entry.singleParentCents > 0 && (
                          <p className="mt-0.5 text-xs text-muted-foreground">
                            {t(k("result.rowSingleParent"), { amount: money(entry.singleParentCents) })}
                          </p>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            ) : (
              <p id="familyAllowance-above" className="rounded-md bg-muted p-3 text-sm text-muted-foreground">
                {t(k("result.aboveBands"), {
                  limit: money(result.bandLimitsCents[3]),
                })}
              </p>
            )}

            <ResultSaveCard topic="budget" />
            <p className="rounded-md bg-muted p-3 text-sm text-muted-foreground">
              {t(k("result.bandLimits"), {
                first: money(result.bandLimitsCents[0]),
                fourth: money(result.bandLimitsCents[3]),
              })}
            </p>
            <p className="text-xs text-muted-foreground">
              {t(k("result.tableNote"), {
                year: String(table.year),
                incomeYear: String(result.incomeYear),
                ias: money(result.iasCents),
                date: new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "UTC" }).format(
                  new Date(table.reviewed),
                ),
              })}
            </p>
            <p className="text-sm text-muted-foreground">{t(k("result.coverage"))}</p>
          </>
        )}
        <p className="sr-only" aria-live="polite" aria-atomic="true">
          {result ? `${t(k("result.monthlyTotal"))}: ${money(result.monthlyTotalCents)}` : ""}
        </p>
      </div>
    </CalculatorLayout>
  );
}
