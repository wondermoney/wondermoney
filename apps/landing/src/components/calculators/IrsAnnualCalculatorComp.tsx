import { useEffect, useRef, useState } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { RadioGroup } from "@/components/ui/radioGroup";
import CalculatorInput from "./CalculatorInput";
import ResultSaveCard from "./ResultSaveCard";
import CalculatorLayout from "./CalculatorLayout";
import CalculatorNextSteps from "./CalculatorNextSteps";
import CalculatorPrintSummary, { type PrintSummaryContent } from "./CalculatorPrintSummary";
import CalculatorResult from "./CalculatorResult";
import { irsAnnualSources, irsJovemSources } from "./calculatorSources";
import { buildIrsAnnualHandoffs } from "@/lib/calculatorHandoff";
import {
  IRS_ANNUAL_COUPLE_EXAMPLE,
  IRS_ANNUAL_EXAMPLE,
  IRS_ANNUAL_HOUSEHOLD_STATUSES,
  IRS_ANNUAL_HOLDER_AMOUNTS,
  IRS_ANNUAL_LIMITS,
  IRS_ANNUAL_TABLES_2026,
  computeIrsAnnual,
  computeIrsAnnualCouple,
  type IrsAnnualComparison,
  type IrsAnnualHolderField,
  type IrsAnnualHolderInput,
  type IrsAnnualHouseholdStatus,
} from "@/lib/calculators/irsAnnual";
import { Select } from "@/components/ui/select";
import { getPageType, pushGtmEvent } from "@/lib/gtm";
import type { Lang } from "@/lib/i18nLocale";
import { formatMoney, formatPercent } from "@/lib/numberFormat";
import { ReactTranslationsProvider, useTranslations } from "@/lib/reactTranslations";
import IrsJovemFields from "./IrsJovemFields";
import IrsJovemComparison from "./IrsJovemComparison";
import { IRS_JOVEM_2026, type IrsJovemInput } from "@/lib/calculators/irsJovem";

const k = (key: string) => `tools.irsAnnual.${key}`;

export default function IrsAnnualCalculatorComp({ locale }: { locale: Lang }) {
  return (
    <ReactTranslationsProvider locale={locale}>
      <IrsAnnualCalculator />
    </ReactTranslationsProvider>
  );
}

/** The amount fields, in the order the form shows them: income first, then the expenses. */
const AMOUNTS: ReadonlyArray<{ field: IrsAnnualHolderField; group: "income" | "expenses" }> = [
  { field: "grossAnnual", group: "income" },
  { field: "socialSecurity", group: "income" },
  { field: "withholding", group: "income" },
  { field: "generalExpenses", group: "expenses" },
  { field: "health", group: "expenses" },
  { field: "education", group: "expenses" },
  { field: "rent", group: "expenses" },
  { field: "mortgageInterest", group: "expenses" },
  { field: "careHomes", group: "expenses" },
  { field: "alimony", group: "expenses" },
  { field: "invoiceIva", group: "expenses" },
];

/** How many dependant age fields the count asks for, within the limit the module validates. */
function resize(ages: number[], count: number): number[] {
  const next = ages.slice(0, count);
  // A new dependant starts with no age, which the module reads as over 6.
  while (next.length < count) next.push(Number.NaN);
  return next;
}

/** The two ways to file: one holder on their own, or the two of them compared. */
type Household = "single" | "couple";

function IrsAnnualCalculator() {
  const { t, locale } = useTranslations();
  const [household, setHousehold] = useState<Household>("single");
  const [input, setInput] = useState(IRS_ANNUAL_EXAMPLE);
  const [couple, setCouple] = useState(IRS_ANNUAL_COUPLE_EXAMPLE);
  const used = useRef(false);
  const asCouple = household === "couple";
  const calculation = computeIrsAnnual(input);
  const coupleCalculation = computeIrsAnnualCouple(couple);
  const valid = asCouple ? coupleCalculation.ok : calculation.ok;
  const result = !asCouple && calculation.ok ? calculation.result : null;
  const comparison = asCouple && coupleCalculation.ok ? coupleCalculation.comparison : null;
  const errors = !asCouple && !calculation.ok ? calculation.errors : {};
  const coupleErrors = asCouple && !coupleCalculation.ok ? coupleCalculation.errors : null;
  const standard = computeIrsAnnual({ ...input, irsJovem: undefined });
  const standardCouple = computeIrsAnnualCouple({ ...couple, holders: [
    { ...couple.holders[0], irsJovem: undefined }, { ...couple.holders[1], irsJovem: undefined },
  ] });
  const anyYoung = couple.holders.some(holder => holder.irsJovem);

  useEffect(() => {
    const touched = asCouple
      ? couple !== IRS_ANNUAL_COUPLE_EXAMPLE
      : input !== IRS_ANNUAL_EXAMPLE;
    if (!touched || !valid || used.current) return;
    used.current = true;
    // Metadata only: never the income, the dependants or the result.
    pushGtmEvent({ event: "tool_used", tool: "irs_annual", page_type: getPageType() });
  }, [asCouple, input, couple, valid]);

  const money = (cents: number) => formatMoney(locale, cents / 100, { decimals: 2 });
  const absolute = (cents: number) => formatMoney(locale, Math.abs(cents) / 100, { decimals: 2 });
  const update = <K extends keyof typeof input>(key: K, value: (typeof input)[K]) =>
    setInput((current) => ({ ...current, [key]: value }));
  const updateHolder = (index: 0 | 1, field: IrsAnnualHolderField, value: number) =>
    setCouple((current) => {
      const holders: [IrsAnnualHolderInput, IrsAnnualHolderInput] = [{ ...current.holders[0] }, { ...current.holders[1] }];
      holders[index] = { ...holders[index], [field]: value };
      return { ...current, holders };
    });
  const updateJovem = (index: 0 | 1, irsJovem: IrsJovemInput | undefined) => setCouple(current => ({
    ...current, holders: index === 0
      ? [{ ...current.holders[0], irsJovem }, current.holders[1]]
      : [current.holders[0], { ...current.holders[1], irsJovem }],
  }));
  const err = (field: keyof typeof errors, params?: Record<string, string>) =>
    errors[field] ? t(k(`errors.${errors[field]}`), params) : undefined;
  const maxError = { max: formatMoney(locale, IRS_ANNUAL_LIMITS.amount, { decimals: 0 }) };

  const amountField = (field: IrsAnnualHolderField) => (
    <CalculatorInput
      id={`irsAnnual-${field}`}
      label={t(k(`fields.${field}`))}
      value={input[field]}
      onChange={(value) => update(field, value)}
      min={0}
      max={IRS_ANNUAL_LIMITS.amount}
      kind="amount"
      step={0.01}
      prefix="€"
      helpText={t(k(`help.${field}`))}
      error={err(field, maxError)}
    />
  );

  /** One holder's eleven amounts, in the same order as the single-holder form. */
  const holderFields = (index: 0 | 1, prefix: string) => {
    const holder = couple.holders[index];
    return AMOUNTS.map(({ field }) => (
      <CalculatorInput
        key={field}
        id={`irsAnnual-${prefix}-${field}`}
        label={t(k(`fields.${field}`))}
        value={holder[field]}
        onChange={(value) => updateHolder(index, field, value)}
        min={0}
        max={IRS_ANNUAL_LIMITS.amount}
        kind="amount"
        step={0.01}
        prefix="€"
        helpText={field === "generalExpenses" ? t(k("couple.expensesHelp")) : undefined}
        error={
          coupleErrors && coupleErrors.holders[index][field]
            ? t(k(`errors.${coupleErrors.holders[index][field]}`), maxError)
            : undefined
        }
      />
    ));
  };

  // The single holder's controls keep the ids they have always had; a couple's take a prefix.
  const idBase = (prefix: string) => (prefix === "single" ? "irsAnnual" : `irsAnnual-${prefix}`);

  const dependantCount = (ages: readonly number[], prefix: string, onCount: (count: number) => void, error?: string) => (
    <CalculatorInput
      id={`${idBase(prefix)}-dependants`}
      label={t(k("fields.dependants"))}
      value={ages.length}
      onChange={(value) => onCount(Number.isNaN(value) ? 0 : Math.round(value))}
      min={0}
      max={IRS_ANNUAL_LIMITS.dependants}
      helpText={t(k("help.dependants"))}
      error={error}
    />
  );

  const dependantAges = (ages: readonly number[], prefix: string, onChange: (ages: number[]) => void) => (
    <div className="grid gap-4 sm:grid-cols-2" role="group" aria-label={t(k("fields.dependantAges"))}>
      {ages.map((age, index) => (
        <CalculatorInput
          key={index}
          id={`${idBase(prefix)}-dependantAge-${index}`}
          label={t(k("fields.dependantAge"), { n: String(index + 1) })}
          value={age}
          onChange={(value) => onChange(ages.map((current, position) => (position === index ? value : current)))}
          min={0}
          max={120}
          helpText={index === 0 ? t(k("help.dependantAge")) : undefined}
        />
      ))}
    </div>
  );

  const balance = result?.balanceCents ?? 0;
  const refunded = balance < 0;
  const settled = balance === 0;
  const deductionsCut =
    result !== null &&
    result.deductions.limitCents !== null &&
    result.deductions.cappedSumCents > result.deductions.limitCents;

  /** The single holder's ledger, shown in the result panel and printed in the summary. */
  const singleItems = result
    ? [
        ...(result.exemptCents > 0 ? [
          { label: t("tools.irsJovem.exempt"), value: `−${money(result.exemptCents)}`, id: "irsAnnual-exempt" },
          { label: t("tools.irsJovem.progression"), value: money(result.progressionIncomeCents), id: "irsAnnual-progression" },
        ] : []),
        { label: t(k("result.specificDeduction")), value: `−${money(result.specificDeductionCents)}`, id: "irsAnnual-specific" },
        ...(result.minimumExistenceAbatementCents > 0
          ? [{ label: t(k("result.minimumExistence")), value: `−${money(result.minimumExistenceAbatementCents)}`, id: "irsAnnual-minimum" }]
          : []),
        { label: t(k("result.taxableIncome")), value: money(result.taxableIncomeCents), id: "irsAnnual-taxable" },
        { label: t(k("result.coleta")), value: money(result.coletaCents), id: "irsAnnual-coleta" },
        { label: t(k("result.deductionsFromTax")), value: `−${money(result.deductions.appliedCents)}`, id: "irsAnnual-deductions" },
        { label: t(k("result.tax")), value: money(result.taxAfterDeductionsCents), id: "irsAnnual-tax" },
        // The solidarity surcharge of art. 68.º-A is not a deduction, so it comes after and is
        // shown on its own line, with the total that adds it.
        ...(result.solidarityCents > 0
          ? [
              { label: t(k("result.solidarity")), value: `+${money(result.solidarityCents)}`, id: "irsAnnual-solidarity" },
              { label: t(k("result.totalTax")), value: money(result.taxCents), id: "irsAnnual-totalTax" },
            ]
          : []),
        { label: t(k("result.withheld")), value: `−${money(result.withholdingCents)}`, id: "irsAnnual-withheld" },
        {
          label: settled
            ? t(k("result.settled"))
            : refunded
              ? t(k("result.refund"))
              : t(k("result.payable")),
          value: absolute(balance),
          id: "irsAnnual-balance",
          highlight: true,
        },
        {
          label: refunded ? t(k("result.perMonthRefund")) : t(k("result.perMonthPayable")),
          value: money(Math.abs(result.monthlyBalanceCents)),
          id: "irsAnnual-monthly",
        },
        {
          label: t(k("result.effectiveRate")),
          value: formatPercent(locale, result.effectiveRateBp / 100, { decimals: 1 }),
          id: "irsAnnual-rate",
        },
      ]
    : [];

  const settlement = (cents: number) =>
    cents > 0 ? t(k("couple.toPay")) : cents < 0 ? t(k("couple.toReceive")) : t(k("result.settled"));

  /**
   * A regime's ledger: the household's figures for that regime, the bill, what was withheld and
   * what it leaves to pay or to take back. The separate regime adds each holder's own settlement,
   * because that is where a reader has to act.
   */
  const regimeItems = (
    totals: {
      exemptCents: number;
      progressionIncomeCents: number;
      taxableIncomeCents: number;
      coletaCents: number;
      deductedCents: number;
      solidarityCents: number;
      taxCents: number;
      withholdingCents: number;
      balanceCents: number;
    },
    prefix: string,
    prelude: { label: string; value: string; id?: string }[] = [],
  ) => [
    ...prelude,
    ...(totals.exemptCents > 0 ? [
      { label: t("tools.irsJovem.exempt"), value: money(totals.exemptCents), id: `${prefix}-exempt` },
      { label: t("tools.irsJovem.progression"), value: money(totals.progressionIncomeCents), id: `${prefix}-progression` },
    ] : []),
    { label: t(k("result.taxableIncome")), value: money(totals.taxableIncomeCents), id: `${prefix}-taxable` },
    { label: t(k("result.coleta")), value: money(totals.coletaCents), id: `${prefix}-coleta` },
    { label: t(k("result.deductionsFromTax")), value: `−${money(totals.deductedCents)}`, id: `${prefix}-deductions` },
    ...(totals.solidarityCents > 0
      ? [{ label: t(k("result.solidarity")), value: `+${money(totals.solidarityCents)}`, id: `${prefix}-solidarity` }]
      : []),
    { label: t(k("result.totalTax")), value: money(totals.taxCents), id: `${prefix}-tax` },
    { label: t(k("result.withheld")), value: `−${money(totals.withholdingCents)}`, id: `${prefix}-withheld` },
    {
      label: settlement(totals.balanceCents),
      value: absolute(totals.balanceCents),
      id: `${prefix}-balance`,
      highlight: true,
    },
  ];

  /** The two returns of the separate regime added up, and each holder's own settlement. */
  const separateTotals = (filings: IrsAnnualComparison["separate"]) => {
    const sum = (pick: (filing: IrsAnnualComparison["separate"][number]) => number) =>
      filings.reduce((total, filing) => total + pick(filing), 0);
    return {
      exemptCents: sum(filing => filing.exemptCents),
      progressionIncomeCents: sum(filing => filing.progressionIncomeCents),
      taxableIncomeCents: sum((filing) => filing.taxableIncomeCents),
      coletaCents: sum((filing) => filing.coletaCents),
      deductedCents: sum((filing) => filing.deductions.appliedCents),
      solidarityCents: sum((filing) => filing.solidarityCents),
      taxCents: sum((filing) => filing.taxCents),
      withholdingCents: sum((filing) => filing.withholdingCents),
      balanceCents: sum((filing) => filing.balanceCents),
    };
  };

  const verdict = comparison
    ? comparison.cheapest === null
      ? t(k("couple.unavailable"))
      : comparison.cheapest === "tie"
        ? t(k("couple.tie"))
        : t(k(`couple.cheaper.${comparison.cheapest}`), { difference: money(Math.abs(comparison.differenceCents ?? 0)) })
    : "";

  /** The couple's two ledgers, shown side by side and printed in the summary. */
  const separateItems = comparison
    ? regimeItems(separateTotals(comparison.separate), "irsAnnual-separate", [
        ...comparison.separate.map((filing, index) => ({
          label: t(k("couple.holderLine"), {
            holder: t(k(index === 0 ? "couple.holderA" : "couple.holderB")),
            settlement: settlement(filing.balanceCents),
          }),
          value: absolute(filing.balanceCents),
          id: `irsAnnual-separate-${index === 0 ? "a" : "b"}`,
        })),
      ])
    : [];
  const jointItems = comparison?.joint
    ? regimeItems(
        {
          exemptCents: comparison.joint.exemptCents,
          progressionIncomeCents: comparison.joint.progressionIncomeCents,
          taxableIncomeCents: comparison.joint.taxableIncomeCents,
          coletaCents: comparison.joint.coletaCents,
          deductedCents: comparison.joint.deductions.appliedCents,
          solidarityCents: comparison.joint.solidarityCents,
          taxCents: comparison.joint.taxCents,
          withholdingCents: comparison.joint.withholdingCents,
          balanceCents: comparison.joint.balanceCents,
        },
        "irsAnnual-joint",
      )
    : [];
  const verdictNote = comparison
    ? comparison.cheapest === null
      ? t(k("couple.unavailableHelp"))
      : t(k("couple.differenceNote"), {
          difference: money(Math.abs(comparison.differenceCents ?? 0)),
          tax: money(comparison.totals.separate.taxCents),
          jointTax: money(comparison.totals.joint?.taxCents ?? 0),
        })
    : "";

  const printSummary = ((): PrintSummaryContent | null => {
    const p = (key: string) => `tools.printSummary.${key}`;
    const amount = (euros: number) => formatMoney(locale, Number.isFinite(euros) ? euros : 0, { decimals: 2 });
    const yesNo = (value: boolean) => t(p(value ? "yes" : "no"));
    const jovem = (value: IrsJovemInput | undefined) =>
      value ? t(p("irsAnnual.irsJovemValue"), { year: String(value.year), age: String(value.age) }) : yesNo(false);
    const ages = (values: readonly number[]) =>
      values.map((age) => (Number.isFinite(age) ? String(age) : "—")).join(", ");
    const dependantRows = (values: readonly number[]) => [
      { label: t(k("fields.dependants")), value: String(values.length) },
      ...(values.length > 0 ? [{ label: t(k("fields.dependantAges")), value: ages(values) }] : []),
    ];
    const ledger = (items: ReadonlyArray<{ label: string; value: string; highlight?: boolean }>) =>
      items.map(({ label, value, highlight }) => ({ label, value, total: highlight }));
    const young = asCouple ? anyYoung : Boolean(input.irsJovem);
    const common = {
      title: t(k("title")),
      reviewed: [
        { date: IRS_ANNUAL_TABLES_2026.reviewed, label: young ? t(p("irsAnnual.reviewedRules")) : undefined },
        ...(young ? [{ date: IRS_JOVEM_2026.reviewed, label: t(p("irsAnnual.reviewedJovem")) }] : []),
      ],
      sources: [...irsAnnualSources(t), ...(young ? irsJovemSources("annual") : [])],
    };
    const householdRow = { label: t(k("household.title")), value: t(k(`household.${household}`)) };

    if (!asCouple && result) {
      return {
        ...common,
        inputs: [
          {
            title: t(k("groups.income")),
            rows: [
              householdRow,
              ...AMOUNTS.filter((entry) => entry.group === "income").map(({ field }) => ({
                label: t(k(`fields.${field}`)),
                value: amount(input[field]),
              })),
              { label: t(p("irsAnnual.irsJovem")), value: jovem(input.irsJovem) },
              ...dependantRows(input.dependantAges),
              { label: t(k("fields.singleParent")), value: yesNo(input.singleParent) },
            ],
          },
          {
            title: t(k("groups.expenses")),
            rows: AMOUNTS.filter((entry) => entry.group === "expenses").map(({ field }) => ({
              label: t(k(`fields.${field}`)),
              value: amount(input[field]),
            })),
          },
        ],
        results: [{ rows: ledger(singleItems), notes: deductionsCut ? [t(k("result.cappedNote"))] : [] }],
      };
    }
    if (asCouple && comparison) {
      return {
        ...common,
        inputs: [
          {
            title: t(k("couple.statusTitle")),
            rows: [
              householdRow,
              { label: t(k("couple.status")), value: t(k(`couple.statuses.${couple.status}`)) },
              ...dependantRows(couple.dependantAges),
            ],
          },
          {
            columns: [t(k("couple.holderA")), t(k("couple.holderB"))],
            rows: [
              { label: t(p("irsAnnual.irsJovem")), value: couple.holders.map((holder) => jovem(holder.irsJovem)) },
              ...IRS_ANNUAL_HOLDER_AMOUNTS.map((field) => ({
                label: t(k(`fields.${field}`)),
                value: couple.holders.map((holder) => amount(holder[field])),
              })),
            ],
          },
        ],
        results: [
          { title: t(k("couple.verdictTitle")), rows: [], notes: [verdict, verdictNote] },
          { title: t(k("couple.separateTitle")), rows: ledger(separateItems) },
          ...(jointItems.length > 0 ? [{ title: t(k("couple.jointTitle")), rows: ledger(jointItems) }] : []),
        ],
      };
    }
    return null;
  })();

  const irsHandoffs = (() => {
    if (!asCouple && result) {
      return buildIrsAnnualHandoffs(locale, {
        balanceCents: result.balanceCents,
        monthlyBalanceCents: result.monthlyBalanceCents,
        annualRent: input.rent,
        annualHealth: input.health,
        annualEducation: input.education,
      });
    }
    if (asCouple && comparison) {
      const useJoint = comparison.cheapest === "joint" && comparison.joint !== null;
      const balanceCents = useJoint
        ? comparison.joint!.balanceCents
        : separateTotals(comparison.separate).balanceCents;
      const monthlyBalanceCents = useJoint
        ? comparison.joint!.monthlyBalanceCents
        : Math.round(balanceCents / 12);
      return buildIrsAnnualHandoffs(locale, {
        balanceCents,
        monthlyBalanceCents,
        annualRent: (couple.holders[0].rent || 0) + (couple.holders[1].rent || 0),
        annualHealth: (couple.holders[0].health || 0) + (couple.holders[1].health || 0),
        annualEducation: (couple.holders[0].education || 0) + (couple.holders[1].education || 0),
      });
    }
    return { budget: null, goal: null };
  })();

  // The card saves the settlement itself: tax to pay as a budget line, a refund as a goal, and
  // nothing when they even out. The budget also exists for the expenses alone, under a refund too.
  const cardHandoff = irsHandoffs.budget?.items.some((item) => item.id === "irs_payable")
    ? irsHandoffs.budget
    : irsHandoffs.goal;

  return (
    <CalculatorLayout>
      <div className="space-y-6 rounded-card border border-border bg-background p-6">
        <RadioGroup
          name="irsAnnual-household"
          legend={t(k("household.title"))}
          legendClassName="mb-1 font-semibold"
          value={household}
          variant="cards"
          onChange={setHousehold}
          className="space-y-3"
          options={(["single", "couple"] as const).map((option) => ({
            value: option,
            id: `irsAnnual-household-${option}`,
            label: t(k(`household.${option}`)),
            description: t(k(`household.${option}Help`)),
          }))}
        />

        {!asCouple && (
          <>
            <fieldset className="space-y-5">
              <legend className="mb-1 text-sm font-semibold text-foreground">{t(k("groups.income"))}</legend>
              {AMOUNTS.filter((entry) => entry.group === "income").map((entry) => (
                <div key={entry.field}>{amountField(entry.field)}</div>
              ))}
              <IrsJovemFields id="irsAnnual-young" value={input.irsJovem} onChange={value => update("irsJovem", value)} />
              {dependantCount(
                input.dependantAges,
                "single",
                (count) => update("dependantAges", resize(input.dependantAges, count)),
                err("dependants", { max: String(IRS_ANNUAL_LIMITS.dependants) }),
              )}
              {input.dependantAges.length > 0 &&
                dependantAges(input.dependantAges, "single", (ages) => update("dependantAges", [...ages]))}
              <label className="flex cursor-pointer items-start gap-3 text-sm font-medium text-foreground">
                <Checkbox
                  id="irsAnnual-singleParent"
                  checked={input.singleParent}
                  onChange={(event) => update("singleParent", event.target.checked)}
                  className="mt-1"
                />
                <span>
                  {t(k("fields.singleParent"))}
                  <span className="mt-1 block text-sm font-normal text-muted-foreground">{t(k("help.singleParent"))}</span>
                </span>
              </label>
            </fieldset>

            <fieldset className="space-y-5 rounded-md bg-muted p-4">
              <legend className="float-left w-full text-sm font-semibold text-foreground">{t(k("groups.expenses"))}</legend>
              <div className="clear-left space-y-5 pt-3">
                {AMOUNTS.filter((entry) => entry.group === "expenses").map((entry) => (
                  <div key={entry.field}>{amountField(entry.field)}</div>
                ))}
              </div>
            </fieldset>
          </>
        )}

        {asCouple && (
          <>
            <fieldset className="space-y-5">
              <legend className="mb-1 text-sm font-semibold text-foreground">{t(k("couple.statusTitle"))}</legend>
              <div className="space-y-1.5">
                <label htmlFor="irsAnnual-status" className="block text-sm font-medium text-foreground">
                  {t(k("couple.status"))}
                </label>
                <Select
                  id="irsAnnual-status"
                  value={couple.status}
                  onChange={(event) =>
                    setCouple((current) => ({ ...current, status: event.target.value as IrsAnnualHouseholdStatus }))
                  }
                >
                  {IRS_ANNUAL_HOUSEHOLD_STATUSES.map((status) => (
                    <option key={status} value={status}>
                      {t(k(`couple.statuses.${status}`))}
                    </option>
                  ))}
                </Select>
                <p className="text-sm text-muted-foreground">{t(k("couple.statusHelp"))}</p>
              </div>
            </fieldset>

            <fieldset className="space-y-5 rounded-md bg-muted p-4">
              <legend className="float-left w-full text-sm font-semibold text-foreground">{t(k("couple.holderA"))}</legend>
              <div className="clear-left space-y-5 pt-3">
                <IrsJovemFields id="irsAnnual-young-a" value={couple.holders[0].irsJovem} onChange={value => updateJovem(0, value)} />
                {holderFields(0, "a")}
              </div>
            </fieldset>

            <fieldset className="space-y-5 rounded-md bg-muted p-4">
              <legend className="float-left w-full text-sm font-semibold text-foreground">{t(k("couple.holderB"))}</legend>
              <div className="clear-left space-y-5 pt-3">
                <p className="text-sm text-muted-foreground">{t(k("couple.holderBHelp"))}</p>
                <IrsJovemFields id="irsAnnual-young-b" value={couple.holders[1].irsJovem} onChange={value => updateJovem(1, value)} />
                {holderFields(1, "b")}
              </div>
            </fieldset>

            <fieldset className="space-y-5">
              <legend className="mb-1 text-sm font-semibold text-foreground">{t(k("couple.dependantsTitle"))}</legend>
              {dependantCount(
                couple.dependantAges,
                "couple",
                (count) => setCouple((current) => ({ ...current, dependantAges: resize([...current.dependantAges], count) })),
                coupleErrors?.dependants
                  ? t(k(`errors.${coupleErrors.dependants}`), { max: String(IRS_ANNUAL_LIMITS.dependants) })
                  : undefined,
              )}
              {couple.dependantAges.length > 0 &&
                dependantAges(couple.dependantAges, "couple", (ages) =>
                  setCouple((current) => ({ ...current, dependantAges: ages })),
                )}
            </fieldset>
          </>
        )}
      </div>

      <div className="space-y-5 rounded-card border border-border bg-background p-6 lg:sticky lg:top-24">
        <div aria-live="polite">
          {asCouple ? (
            comparison ? (
              <div className="space-y-4">
                <div className="rounded-md bg-muted p-4">
                  <p className="text-sm font-medium text-foreground">{t(k("couple.verdictTitle"))}</p>
                  <p id="irsAnnual-verdict" className="mt-1 font-mono text-xl font-semibold tracking-tight text-primary">
                    {verdict}
                  </p>
                  <p className="mt-2 text-sm text-muted-foreground">{verdictNote}</p>
                </div>
                <div className="grid gap-6 lg:grid-cols-2">
                  <div>
                    <h3 className="mb-2 text-sm font-semibold text-foreground">{t(k("couple.separateTitle"))}</h3>
                    <CalculatorResult items={separateItems} />
                  </div>
                  {comparison.joint && (
                    <div>
                      <h3 className="mb-2 text-sm font-semibold text-foreground">{t(k("couple.jointTitle"))}</h3>
                      <CalculatorResult items={jointItems} />
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">{t(k("errors.summary"))}</p>
            )
          ) : result ? (
            <CalculatorResult items={singleItems} />
          ) : (
            <p className="text-sm text-muted-foreground">{t(k("errors.summary"))}</p>
          )}
        </div>
        {result && result.deductions.cuts.length > 0 && (
          <div className="rounded-md bg-muted p-3">
            <p className="text-sm font-medium text-foreground">{t(k("result.cutsTitle"))}</p>
            <ul className="mt-2 space-y-1 text-sm text-muted-foreground">
              {result.deductions.cuts.map((cut) => (
                <li key={cut.field} className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <span>{t(k(`fields.${cut.field}`))}</span>
                  <span className="font-mono text-foreground">
                    {"−"}
                    {money(cut.appliedCents)}{" "}
                    <span className="font-sans text-muted-foreground">
                      {t(k("result.cutFrom"), { requested: money(cut.requestedCents) })}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {(result || comparison) && <ResultSaveCard handoff={cardHandoff} topic="budget" />}
        {result && (
          <>
            {input.irsJovem && standard.ok && <IrsJovemComparison id="irsAnnual-young-single" kind="annual"
              standardCents={standard.result.taxCents} jovemCents={result.taxCents} />}
            {deductionsCut && (
              <p className="rounded-md bg-muted p-3 text-sm text-muted-foreground">{t(k("result.cappedNote"))}</p>
            )}
            <p className="rounded-md bg-muted p-3 text-sm text-muted-foreground">{t(k("result.note"))}</p>
            <CalculatorNextSteps routeId="toolIrsAnnual" />
          </>
        )}
        {comparison && (
          <>
            {anyYoung && standardCouple.ok && <>
              <IrsJovemComparison id="irsAnnual-young-separate" kind="annual" filing="Separate"
                standardCents={standardCouple.comparison.totals.separate.taxCents} jovemCents={comparison.totals.separate.taxCents} />
              {comparison.joint && standardCouple.comparison.joint && <IrsJovemComparison id="irsAnnual-young-joint" kind="annual" filing="Joint"
                standardCents={standardCouple.comparison.joint.taxCents} jovemCents={comparison.joint.taxCents} />}
            </>}
            <p className="rounded-md bg-muted p-3 text-sm text-muted-foreground">{t(k("couple.expenseNote"))}</p>
            <p className="rounded-md bg-muted p-3 text-sm text-muted-foreground">{t(k("couple.note"))}</p>
            <CalculatorNextSteps routeId="toolIrsAnnual" />
          </>
        )}
      </div>
      {printSummary && <CalculatorPrintSummary routeId="toolIrsAnnual" {...printSummary} />}
    </CalculatorLayout>
  );
}
