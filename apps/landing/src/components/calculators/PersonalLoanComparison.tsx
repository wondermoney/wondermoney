import { useMemo, useState } from "react";
import { Plus, X } from "lucide-react";
import CalculatorInput from "./CalculatorInput";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { FieldMessage } from "@/components/ui/fieldMessage";
import {
  PERSONAL_LOAN_LIMITS,
  maxUpfrontFees,
  type PersonalLoanInput,
  type PersonalLoanResult,
} from "@/lib/calculators/personalLoan";
import {
  PERSONAL_LOAN_COMPARISON_EXAMPLE,
  PERSONAL_LOAN_COMPARISON_LIMITS,
  computeLoanComparison,
  nextOffer,
  type LoanOfferCompared,
  type LoanOfferErrors,
  type LoanOfferInput,
} from "@/lib/calculators/personalLoanComparison";
import { formatMoney, formatNumber, formatPercent } from "@/lib/numberFormat";
import { useTranslations } from "@/lib/reactTranslations";

const k = (key: string) => `tools.personalLoan.compare.${key}`;
const above = (key: string) => `tools.personalLoan.${key}`;
const LIMITS = PERSONAL_LOAN_COMPARISON_LIMITS;
const LOAN = PERSONAL_LOAN_LIMITS;

interface Props {
  /**
   * The loan entered in the calculator above. Its amount and its fees are the shared
   * assumptions of the comparison, and its rate and term start the first offer.
   */
  loan: PersonalLoanInput;
  /** Called on every edit, so the page reports one tool use however the figures were reached. */
  onEdit: () => void;
}

/**
 * Several offers for the amount entered above, side by side: what each one costs each month,
 * its estimated APR and what it costs in all, under the same fees and insurance.
 *
 * The comparison never asks for the amount or the fees a second time: it reads them from the
 * calculator above, which is also where the first offer's rate and term come from. An offer
 * that charges different fees turns on its own and brings them. The table names the offer that
 * costs the least in all and, when it is another one, the offer with the lowest payment.
 */
export default function PersonalLoanComparison({ loan, onEdit }: Props) {
  const { t, locale } = useTranslations();
  const [offers, setOffers] = useState<LoanOfferInput[]>(() => [
    {
      ...PERSONAL_LOAN_COMPARISON_EXAMPLE.offers[0],
      annualRate: loan.annualRate,
      termMonths: loan.termMonths,
    },
    { ...PERSONAL_LOAN_COMPARISON_EXAMPLE.offers[1] },
  ]);

  const { amount, upfrontFees, monthlyFees } = loan;
  const comparison = useMemo(
    () => computeLoanComparison({ amount, upfrontFees, monthlyFees, offers }),
    [amount, upfrontFees, monthlyFees, offers],
  );

  const exact = (value: number) => formatMoney(locale, value, { decimals: 2 });
  const euros = (value: number) => formatMoney(locale, value, { decimals: 0 });
  const percent = (value: number, decimals = 2) => formatPercent(locale, value, { decimals });
  const rateText = (value: number) => percent(value, Number.isInteger(value) ? 0 : 1);
  const months = (value: number) => formatNumber(locale, value);
  const nameOf = (offer: LoanOfferInput, index: number) =>
    offer.label.trim() || t(k("offer"), { number: months(index + 1) });

  const update = (id: number, changes: Partial<LoanOfferInput>) => {
    onEdit();
    setOffers((current) => current.map((offer) => (offer.id === id ? { ...offer, ...changes } : offer)));
  };
  const add = () => {
    const added = nextOffer(offers, {
      annualRate: offers[offers.length - 1].annualRate,
      termMonths: offers[offers.length - 1].termMonths,
    });
    if (!added) return;
    onEdit();
    setOffers((current) => [...current, added]);
  };
  const remove = (id: number) => {
    if (offers.length <= LIMITS.minOffers) return;
    onEdit();
    setOffers((current) => current.filter((offer) => offer.id !== id));
  };

  const errorFor = (offer: LoanOfferCompared, field: keyof LoanOfferErrors) => {
    const error = offer.errors[field];
    if (!error) return undefined;

    const limits: Record<keyof LoanOfferErrors, Record<string, string>> = {
      annualRate: { max: percent(LOAN.maxAnnualRate, 0) },
      termMonths: { min: months(LOAN.minTermMonths), max: months(LOAN.maxTermMonths) },
      upfrontFees: { max: Number.isFinite(amount) ? exact(maxUpfrontFees(amount)) : "" },
      monthlyFees: { max: euros(LOAN.maxMonthlyFees) },
    };

    return t(above(`errors.${field}.${error}`), limits[field]);
  };

  // The ranking only exists when every offer computes, so its offer is always there.
  const byId = new Map(comparison.offers.map((offer, index) => [offer.input.id, { offer, index }]));
  const resultOf = (id: number | undefined): PersonalLoanResult | undefined =>
    id === undefined ? undefined : byId.get(id)?.offer.result ?? undefined;
  const nameOfId = (id: number | undefined) => {
    const entry = id === undefined ? undefined : byId.get(id);
    return entry ? nameOf(entry.offer.input, entry.index) : "";
  };

  const ranking = comparison.ranking;
  const cheapest = resultOf(ranking?.cheapestId);
  const lowestPayment = resultOf(ranking?.lowestPaymentId);

  const rows: Array<{ label: string; value: (result: PersonalLoanResult) => string }> = [
    { label: t(k("rows.monthlyPayment")), value: (result) => exact(result.monthlyPayment) },
    {
      label: t(k("rows.apr")),
      value: (result) =>
        result.apr > LOAN.maxShownApr
          ? t(above("result.aprOver"), { max: percent(LOAN.maxShownApr, 0) })
          : percent(result.apr),
    },
    { label: t(k("rows.totalInterest")), value: (result) => exact(result.totalInterest) },
    { label: t(k("rows.totalFees")), value: (result) => exact(result.totalFees) },
    { label: t(k("rows.totalRepaid")), value: (result) => exact(result.totalRepaid) },
  ];

  const cell = "px-3 py-1.5 text-right font-mono whitespace-nowrap";

  return (
    <section className="mt-12" aria-labelledby="personal-loan-compare-title">
      <h2
        id="personal-loan-compare-title"
        className="text-2xl font-semibold tracking-tight text-foreground"
      >
        {t(k("title"))}
      </h2>
      <p className="mt-2 max-w-3xl text-muted-foreground">{t(k("description"))}</p>
      <p className="mt-2 max-w-3xl text-sm text-muted-foreground">{t(k("sharedNote"))}</p>

      <div className="mt-6 grid grid-cols-1 gap-5 sm:grid-cols-2">
        {comparison.offers.map((offer, index) => {
          const { input } = offer;
          const id = input.id;
          const name = nameOf(input, index);

          return (
            <fieldset
              key={id}
              className="relative min-w-0 space-y-4 rounded-card border border-border bg-background p-5"
            >
              <legend className="max-w-full px-1 pr-12 text-sm font-semibold text-foreground">
                {name}
              </legend>
              {offers.length > LIMITS.minOffers && (
                <button
                  type="button"
                  onClick={() => remove(id)}
                  aria-label={t(k("remove"), { name })}
                  className="absolute right-3 top-3 inline-flex h-8 w-8 items-center justify-center rounded-md border border-input bg-secondary text-secondary-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.98] motion-reduce:active:scale-100"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              )}

              <div className="space-y-1.5">
                <label
                  htmlFor={`personalLoan-offer-${id}-name`}
                  className="block text-sm font-medium text-foreground"
                >
                  {t(k("label"))}
                </label>
                <Input
                  id={`personalLoan-offer-${id}-name`}
                  type="text"
                  value={input.label}
                  maxLength={LIMITS.maxLabelLength}
                  placeholder={t(k("labelPlaceholder"))}
                  onChange={(event) => update(id, { label: event.currentTarget.value })}
                />
              </div>

              <CalculatorInput
                id={`personalLoan-offer-${id}-rate`}
                label={t(k("rate"))}
                value={input.annualRate}
                onChange={(value) => update(id, { annualRate: value })}
                min={0}
                max={LOAN.maxAnnualRate}
                step={0.1}
                suffix="%"
                error={errorFor(offer, "annualRate")}
              />
              <CalculatorInput
                id={`personalLoan-offer-${id}-term`}
                label={t(k("term"))}
                value={input.termMonths}
                onChange={(value) => update(id, { termMonths: value })}
                min={LOAN.minTermMonths}
                max={LOAN.maxTermMonths}
                step={6}
                suffix={t(above("months"))}
                error={errorFor(offer, "termMonths")}
              />

              <div>
                <label className="flex cursor-pointer items-start gap-3 text-sm font-medium text-foreground">
                  <Checkbox
                    checked={input.ownFees}
                    onChange={(event) => update(id, { ownFees: event.currentTarget.checked })}
                    className="mt-1"
                  />
                  <span>{t(k("ownFees"))}</span>
                </label>
                <FieldMessage className="pl-7">{t(k("ownFeesHelp"))}</FieldMessage>
              </div>

              {input.ownFees && (
                <>
                  <CalculatorInput
                    id={`personalLoan-offer-${id}-upfront`}
                    label={t(above("upfrontFees"))}
                    value={input.upfrontFees}
                    onChange={(value) => update(id, { upfrontFees: value })}
                    min={0}
                    kind="amount"
                    step={10}
                    prefix="€"
                    error={errorFor(offer, "upfrontFees")}
                  />
                  <CalculatorInput
                    id={`personalLoan-offer-${id}-monthly`}
                    label={t(above("monthlyFees"))}
                    value={input.monthlyFees}
                    onChange={(value) => update(id, { monthlyFees: value })}
                    min={0}
                    max={LOAN.maxMonthlyFees}
                    kind="amount"
                    step={1}
                    prefix="€"
                    error={errorFor(offer, "monthlyFees")}
                  />
                </>
              )}
            </fieldset>
          );
        })}
      </div>

      <div className="mt-4">
        {offers.length < LIMITS.maxOffers ? (
          <button
            type="button"
            onClick={add}
            className="inline-flex h-10 items-center gap-2 rounded-md border border-input bg-secondary px-4 text-sm font-medium text-secondary-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.98] motion-reduce:active:scale-100"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            {t(k("add"))}
          </button>
        ) : (
          <p className="text-sm text-muted-foreground">{t(k("max"), { max: months(LIMITS.maxOffers) })}</p>
        )}
      </div>

      <div className="mt-8">
        {!ranking && <p className="text-sm text-muted-foreground">{t(k("errors.incomplete"))}</p>}

        <div className="mt-3 overflow-x-auto rounded-card border border-border">
          <table className="w-full min-w-[36rem] text-sm" aria-labelledby="personal-loan-compare-title">
            <thead className="bg-paper-2 text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-2 text-left font-medium">
                  <span className="sr-only">{t(k("rows.figure"))}</span>
                </th>
                {comparison.offers.map((offer, index) => {
                  const { annualRate, termMonths } = offer.input;
                  const known = Number.isFinite(annualRate) && Number.isFinite(termMonths);

                  return (
                    <th key={offer.input.id} scope="col" className="px-3 py-2 text-right font-medium">
                      <span className="block text-foreground">{nameOf(offer.input, index)}</span>
                      {known && (
                        <span className="mt-0.5 block text-xs font-normal">
                          {t(k("headerDetail"), {
                            rate: rateText(annualRate),
                            months: months(Math.round(termMonths)),
                          })}
                        </span>
                      )}
                      <span className="mt-1 flex flex-wrap justify-end gap-1">
                        {ranking?.cheapestId === offer.input.id && (
                          <Badge variant="default">{t(k("badgeCheapest"))}</Badge>
                        )}
                        {ranking?.lowestPaymentId === offer.input.id && (
                          <Badge variant="secondary">{t(k("badgeLowestPayment"))}</Badge>
                        )}
                      </span>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody className="text-foreground">
              {rows.map((row) => (
                <tr key={row.label} className="border-t border-border-2">
                  <th scope="row" className="px-3 py-1.5 text-left font-normal text-ink-2">
                    {row.label}
                  </th>
                  {comparison.offers.map((offer) => (
                    <td key={offer.input.id} className={cell}>
                      {offer.result ? row.value(offer.result) : "—"}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {ranking && cheapest && lowestPayment && (
          <ul className="mt-4 space-y-1 text-sm leading-6 text-muted-foreground" aria-live="polite">
            {ranking.cheapestId === ranking.lowestPaymentId ? (
              <li>
                {t(k("summaryBoth"), {
                  name: nameOfId(ranking.cheapestId),
                  payment: exact(cheapest.monthlyPayment),
                  total: exact(cheapest.totalRepaid),
                })}
              </li>
            ) : (
              <>
                <li>
                  {t(k("summaryCheapest"), {
                    name: nameOfId(ranking.cheapestId),
                    total: exact(cheapest.totalRepaid),
                  })}
                </li>
                <li>
                  {t(k("summaryPayment"), {
                    name: nameOfId(ranking.lowestPaymentId),
                    payment: exact(lowestPayment.monthlyPayment),
                    extra: exact(ranking.extraOverCheapest[ranking.lowestPaymentId]),
                  })}
                </li>
              </>
            )}
          </ul>
        )}

        <p className="mt-4 border-t border-border pt-4 text-sm leading-6 text-muted-foreground">
          {t(k("note"))}
        </p>
      </div>
    </section>
  );
}
