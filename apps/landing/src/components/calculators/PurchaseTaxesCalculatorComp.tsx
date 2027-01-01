import { useEffect, useRef, useState } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { RadioGroup } from "@/components/ui/radioGroup";
import CalculatorInput from "./CalculatorInput";
import ResultSaveCard from "./ResultSaveCard";
import CalculatorLayout from "./CalculatorLayout";
import CalculatorNextSteps from "./CalculatorNextSteps";
import CalculatorPrintSummary, { type PrintSummaryContent } from "./CalculatorPrintSummary";
import CalculatorResult from "./CalculatorResult";
import { purchaseTaxesSources } from "./calculatorSources";
import { buildPurchaseTaxesGoalHandoff } from "@/lib/calculatorHandoff";
import {
  HOME_PURCHASE_COSTS,
  HOME_PURCHASE_EXAMPLE,
  HOME_PURCHASE_LIMITS,
  PURCHASE_TAXES_TABLES,
  PURCHASE_TAX_YEARS,
  REGIONS,
  USES,
  YOUNG_LIMITS,
  computeHomePurchaseCash,
  type HomePurchaseInput,
  type HomePurchaseNumberField,
} from "@/lib/calculators/purchaseTaxes";
import { getPageType, pushGtmEvent } from "@/lib/gtm";
import type { Lang } from "@/lib/i18nLocale";
import { formatMoney, formatPercent } from "@/lib/numberFormat";
import { ReactTranslationsProvider, useTranslations } from "@/lib/reactTranslations";

const k = (key: string) => `tools.purchaseTaxes.${key}`;

export default function PurchaseTaxesCalculatorComp({ locale }: { locale: Lang }) {
  return (
    <ReactTranslationsProvider locale={locale}>
      <PurchaseTaxesCalculator />
    </ReactTranslationsProvider>
  );
}

function PurchaseTaxesCalculator() {
  const { t, locale } = useTranslations();
  const [input, setInput] = useState<HomePurchaseInput>(HOME_PURCHASE_EXAMPLE);
  /** A full cash purchase: the down payment is the price and there is no bank and no mortgage. */
  const [cashPurchase, setCashPurchase] = useState(false);
  const used = useRef(false);
  const effective = cashPurchase ? { ...input, downPayment: input.price } : input;
  const calculation = computeHomePurchaseCash(effective);
  const valid = calculation.ok;
  const money = (value: number) => formatMoney(locale, value, { decimals: 2 });
  const euros = (value: number) => formatMoney(locale, value, { decimals: 0 });
  // The published emoluments and charge defaults, so the help texts cannot drift from the data.
  const costValues = {
    registration: euros(HOME_PURCHASE_COSTS.registration.purchase),
    mortgageRegistration: euros(HOME_PURCHASE_COSTS.registration.mortgage),
    registrationBoth: euros(
      HOME_PURCHASE_COSTS.registration.purchase + HOME_PURCHASE_COSTS.registration.mortgage,
    ),
    dossier: euros(HOME_PURCHASE_COSTS.bankCharges.dossier),
    appraisalFee: euros(HOME_PURCHASE_COSTS.bankCharges.appraisal),
    otherCharges: euros(HOME_PURCHASE_COSTS.bankCharges.other),
  };

  useEffect(() => {
    if (effective === HOME_PURCHASE_EXAMPLE || !valid || used.current) return;
    used.current = true;
    pushGtmEvent({ event: "tool_used", tool: "purchase_taxes", page_type: getPageType() });
  }, [effective, valid]);

  const field = (id: HomePurchaseNumberField) => {
    const error = calculation.ok ? undefined : calculation.errors[id];
    return (
      <CalculatorInput
        key={id}
        id={`purchaseTaxes-${id}`}
        label={t(k(`fields.${id}`))}
        helpText={t(k(`help.${id}`), costValues)}
        value={input[id]}
        onChange={(value) => setInput((current) => ({ ...current, [id]: value }))}
        min={0}
        max={HOME_PURCHASE_LIMITS[id]}
        kind="amount"
        step={1}
        prefix="€"
        error={error
          ? t(k(`errors.${error}`), { max: formatMoney(locale, HOME_PURCHASE_LIMITS[id], { decimals: 0 }) })
          : undefined}
      />
    );
  };

  const result = calculation.ok ? calculation.result : null;
  const own = input.use === "ownPermanent";
  const limits = YOUNG_LIMITS(input.region, input.year);
  const youngValues = {
    full: formatMoney(locale, limits.full, { decimals: 0 }),
    partial: formatMoney(locale, limits.partial, { decimals: 0 }),
  };

  /** The two ledgers, shown in the result panel and printed in the summary. */
  const financedItems = result
    ? [
        { label: t(k("result.total")), value: money(result.totalFinanced), highlight: true, id: "purchaseTaxes-total" },
        { label: t(k("result.downPayment")), value: money(result.downPayment) },
        { label: t(k("result.reference")), value: money(result.reference) },
        { label: t(k("result.imt")), value: money(result.imt) },
        { label: t(k("result.stampPurchase")), value: money(result.stampPurchase) },
        ...(result.loan > 0 ? [{ label: t(k("result.stampLoan")), value: money(result.stampLoan) }] : []),
        { label: t(k("result.taxesTotal")), value: money(result.taxesTotal) },
        { label: t(k("result.registration")), value: money(result.registration) },
        ...(result.mortgageRegistration > 0
          ? [{ label: t(k("result.mortgageRegistration")), value: money(result.mortgageRegistration) }]
          : []),
        ...(result.loan > 0
          ? [
              { label: t(k("result.dossier")), value: money(result.dossier) },
              { label: t(k("result.appraisalFee")), value: money(result.appraisalFee) },
              { label: t(k("result.otherCharges")), value: money(result.otherCharges) },
              { label: t(k("result.stampOnCommissions")), value: money(result.stampOnCommissions) },
            ]
          : []),
      ]
    : [];
  const cashItems = result
    ? [
        { label: t(k("result.cashTotal")), value: money(result.totalCash), highlight: true, id: "purchaseTaxes-cash-total" },
        { label: t(k("result.price")), value: money(input.price) },
        { label: t(k("result.imt")), value: money(result.imtCash) },
        { label: t(k("result.stampPurchase")), value: money(result.stampPurchaseCash) },
        { label: t(k("result.registration")), value: money(result.registration) },
      ]
    : [];

  const printSummary = ((): PrintSummaryContent | null => {
    if (!result) return null;
    const p = (key: string) => `tools.printSummary.${key}`;
    const yesNo = (value: boolean) => t(p(value ? "yes" : "no"));
    const amount = (id: HomePurchaseNumberField) => ({ label: t(k(`fields.${id}`)), value: money(input[id]) });
    const ledger = (items: ReadonlyArray<{ label: string; value: string; highlight?: boolean }>) =>
      items.map(({ label, value, highlight }) => ({ label, value, total: highlight }));
    const exemption =
      result.exemption !== "none"
        ? [t(k(result.exemption === "full" ? "result.exemptFull" : "result.exemptPartial"), { saving: money(result.youngSaving) })]
        : input.young && own
          ? [t(k("result.exemptNone"), youngValues)]
          : [];
    return {
      title: t(k("title")),
      reviewed: [
        { date: PURCHASE_TAXES_TABLES[input.year].reviewedOn, label: t(p("purchaseTaxes.reviewedTaxes")) },
        { date: HOME_PURCHASE_COSTS.reviewedOn, label: t(p("purchaseTaxes.reviewedCharges")) },
      ],
      inputs: [
        {
          title: t(k("propertyTitle")),
          rows: [
            { label: t(k("fields.year")), value: String(input.year) },
            amount("price"),
            amount("taxValue"),
            { label: t(k("fields.region")), value: t(k(`regions.${input.region}`)) },
            { label: t(k("fields.use")), value: t(k(`uses.${input.use}`)) },
            ...(own ? [{ label: t(k("fields.young")), value: yesNo(input.young) }] : []),
          ],
        },
        {
          title: t(k("financingTitle")),
          rows: [
            { label: t(k("fields.cashPurchase")), value: yesNo(cashPurchase) },
            ...(cashPurchase ? [] : [amount("downPayment")]),
            amount("valuation"),
          ],
        },
        {
          title: t(k("chargesTitle")),
          rows: [
            amount("registration"),
            ...(cashPurchase
              ? []
              : (["mortgageRegistration", "dossier", "appraisalFee", "otherCharges"] as const).map(amount)),
          ],
        },
      ],
      results: [
        ...(cashPurchase
          ? []
          : [
              {
                title: t(k("result.financedTitle")),
                rows: ledger(financedItems),
                notes: [
                  t(k("result.beyondFinanced"), { amount: money(result.beyondFinanced) }),
                  t(k("result.effectiveRate"), { rate: formatPercent(locale, result.taxRate, { decimals: 2 }) }),
                  ...(result.loan > 0 ? [t(k("result.ltv"), { rate: formatPercent(locale, result.ltv, { decimals: 1 }) })] : []),
                  ...(result.appraisalBelowPrice ? [t(k("result.appraisalBelow"))] : []),
                ],
              },
            ]),
        {
          title: t(k("result.cashTitle")),
          rows: ledger(cashItems),
          notes: [t(k("result.beyondCash"), { amount: money(result.beyondCash) }), ...exemption],
        },
      ],
      sources: purchaseTaxesSources(t, [input.year]),
    };
  })();

  // Under the total it saves: the financed purchase's, or the cash one's when paying in full.
  const saveCard = result && (
    <ResultSaveCard
      topic="savings"
      handoff={buildPurchaseTaxesGoalHandoff(locale, {
        cashPurchase,
        totalFinanced: result.totalFinanced,
        totalCash: result.totalCash,
      })}
    />
  );

  return (
    <CalculatorLayout>
      <div className="space-y-6 rounded-card border border-border bg-background p-6">
        <fieldset className="space-y-4">
          <legend className="mb-3 text-lg font-semibold">{t(k("propertyTitle"))}</legend>
          <RadioGroup
            name="purchaseTaxes-year"
            legend={t(k("fields.year"))}
            value={String(input.year)}
            options={PURCHASE_TAX_YEARS.map((value) => ({ value: String(value), label: String(value) }))}
            onChange={(value) =>
              setInput((current) => ({
                ...current,
                year: PURCHASE_TAX_YEARS.find((year) => String(year) === value) ?? current.year,
              }))
            }
          />
          {field("price")}
          {field("taxValue")}
          <RadioGroup
            name="purchaseTaxes-region"
            legend={t(k("fields.region"))}
            value={input.region}
            options={REGIONS.map((value) => ({ value, label: t(k(`regions.${value}`)) }))}
            onChange={(region) => setInput((current) => ({ ...current, region }))}
          />
          <RadioGroup
            name="purchaseTaxes-use"
            legend={t(k("fields.use"))}
            value={input.use}
            options={USES.map((value) => ({ value, label: t(k(`uses.${value}`)) }))}
            onChange={(use) => setInput((current) => ({ ...current, use }))}
          />
        </fieldset>
        <div className="border-t border-border pt-5">
          <fieldset className="space-y-4">
            <legend className="mb-3 text-lg font-semibold">{t(k("financingTitle"))}</legend>
            <label className="flex cursor-pointer items-start gap-3 text-sm font-medium text-foreground">
              <Checkbox
                id="purchaseTaxes-cashPurchase"
                checked={cashPurchase}
                onChange={(event) => setCashPurchase(event.target.checked)}
                className="mt-1"
              />
              <span>{t(k("fields.cashPurchase"))}</span>
            </label>
            <p className="text-xs text-muted-foreground">{t(k("help.cashPurchase"))}</p>
            {!cashPurchase && field("downPayment")}
            {field("valuation")}
          </fieldset>
        </div>
        <div className="border-t border-border pt-5">
          <fieldset className="space-y-4">
            <legend className="mb-3 text-lg font-semibold">{t(k("chargesTitle"))}</legend>
            <p className="text-xs text-muted-foreground">{t(k("chargesNote"))}</p>
            {field("registration")}
            {!cashPurchase && field("mortgageRegistration")}
            {!cashPurchase && field("dossier")}
            {!cashPurchase && field("appraisalFee")}
            {!cashPurchase && field("otherCharges")}
          </fieldset>
        </div>
        <div className="border-t border-border pt-5">
          <fieldset className="space-y-3">
            <legend className="mb-3 text-lg font-semibold">{t(k("youngTitle"))}</legend>
            {own ? (
              <>
                <label className="flex cursor-pointer items-start gap-3 text-sm font-medium text-foreground">
                  <Checkbox
                    id="purchaseTaxes-young"
                    checked={input.young}
                    onChange={(event) => setInput((current) => ({ ...current, young: event.target.checked }))}
                    className="mt-1"
                  />
                  <span>{t(k("fields.young"))}</span>
                </label>
                <p className="text-xs text-muted-foreground">{t(k("youngNote"), youngValues)}</p>
              </>
            ) : (
              <p className="text-sm text-muted-foreground">{t(k("youngUnavailable"))}</p>
            )}
          </fieldset>
        </div>
      </div>
      <div className="space-y-5 rounded-card border border-border bg-background p-6 lg:sticky lg:top-24">
        {!result && <p className="text-sm text-muted-foreground">{t(k("errors.summary"))}</p>}
        {result && (
          <>
            {!cashPurchase && (
            <div>
              <h2 className="mb-3 text-lg font-semibold">{t(k("result.financedTitle"))}</h2>
              <CalculatorResult items={financedItems} />
              <p className="mt-2 text-sm text-muted-foreground">
                {t(k("result.beyondFinanced"), { amount: money(result.beyondFinanced) })}
              </p>
              <p className="mt-1 text-sm text-muted-foreground">
                {t(k("result.effectiveRate"), { rate: formatPercent(locale, result.taxRate, { decimals: 2 }) })}
              </p>
              {result.loan > 0 && (
                <p className="mt-1 text-sm text-muted-foreground">
                  {t(k("result.ltv"), { rate: formatPercent(locale, result.ltv, { decimals: 1 }) })}
                </p>
              )}
              {result.appraisalBelowPrice && (
                <p className="mt-1 text-sm text-muted-foreground">{t(k("result.appraisalBelow"))}</p>
              )}
            </div>
            )}
            {!cashPurchase && saveCard}
            <div className={cashPurchase ? "" : "border-t border-border pt-5"}>
              <h2 className="mb-3 text-lg font-semibold">{t(k("result.cashTitle"))}</h2>
              <CalculatorResult items={cashItems} />
              <p className="mt-2 text-sm text-muted-foreground">
                {t(k("result.beyondCash"), { amount: money(result.beyondCash) })}
              </p>
            </div>
            {cashPurchase && saveCard}
            {result.exemption !== "none" && (
              <p className="rounded-md bg-paper-2 p-3 text-sm text-foreground">
                {t(k(result.exemption === "full" ? "result.exemptFull" : "result.exemptPartial"), {
                  saving: money(result.youngSaving),
                })}
              </p>
            )}
            {input.young && own && result.exemption === "none" && (
              <p className="text-sm text-muted-foreground">{t(k("result.exemptNone"), youngValues)}</p>
            )}
            <CalculatorNextSteps routeId="toolPurchaseTaxes" />
            <p className="text-xs text-muted-foreground">
              {t(k("result.tableNote"), {
                year: String(input.year),
                date: PURCHASE_TAXES_TABLES[input.year].reviewedOn,
                chargesDate: HOME_PURCHASE_COSTS.reviewedOn,
              })}
            </p>
          </>
        )}
        <p className="sr-only" aria-live="polite" aria-atomic="true">
          {result ? `${t(k("result.total"))}: ${money(result.totalFinanced)}` : ""}
        </p>
      </div>
      {printSummary && <CalculatorPrintSummary routeId="toolPurchaseTaxes" {...printSummary} />}
    </CalculatorLayout>
  );
}
