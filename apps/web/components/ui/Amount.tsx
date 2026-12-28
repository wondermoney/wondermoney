"use client";

import { currencyFractionDigits } from "@wondermoney/shared/budget-recurrence";
import { useLocale, useTranslations } from "next-intl";

import { maskMoneyParts } from "@/lib/privacy/mask";
import { usePrivacyMode } from "@/lib/privacy/usePrivacyMode";
import { cn } from "@/lib/utils";
import {
  FINANCIAL_VALUE_LAYOUT,
  getAmountClassName,
  getDeltaClassName,
  getThresholdClassName,
  isCurrencyCode,
  normalizeFinancialLocale,
} from "@/lib/utils/formatCurrency";
import { TRUE_MINUS } from "@/lib/utils/formatPercentage";

/**
 * The one way to render money.
 *
 * Two things it does that a bare `formatCurrency()` call cannot (DESIGN.md § 9
 * rules 1 and 3):
 *
 * 1. **The unit recedes.** `Intl.NumberFormat` with `style: "currency"` returns
 *    one atomic string — `€11,250.00` — with no seam to style. Split through
 *    `formatToParts`, the symbol can sit in muted ink while the magnitude
 *    stays in foreground, so the eye compares figures down a column and skips
 *    a token that is identical on every row.
 * 2. **Absence is `—`, not `0`.** A zero is a measurement. Passing `null`
 *    renders an em-dash, because the alternative is what made Apple render as
 *    `US$0.00` beside a chart showing $330.
 *
 * Position is **not** hardcoded: the symbol prefixes in `en` (`€11,250.00`)
 * and suffixes in `pt` (`11 250,00 €`), so the parts are rendered in the order
 * the locale returns them.
 *
 * 3. **Privacy mode masks it.** While privacy mode is on the figure is replaced
 *    by a fixed `•••••` beside the symbol. The real value is not in the DOM,
 *    the mask is hidden from assistive tech and cannot be selected, and a
 *    screen reader hears "Hidden amount" instead. The tone falls back to
 *    `level`, since a red or green mask would still give the sign away.
 */

export type AmountTone = "level" | "delta" | "threshold";

const TONE_CLASS: Record<AmountTone, (value: number) => string> = {
  // A balance, a total, an amount held — never coloured by its sign.
  level: () => getAmountClassName(),
  // A change against a baseline — direction is the information.
  delta: (value) => getDeltaClassName(value),
  // A level that is only exceptional once it goes negative.
  threshold: (value) => getThresholdClassName(value),
};

export interface AmountProps {
  /** `null` / `undefined` / `NaN` all render as an em-dash. */
  value: number | null | undefined;
  /** `null` when the currency is not known: the plain figure, with no symbol. Defaults to EUR. */
  currency?: string | null;
  /** How the figure earns (or does not earn) colour. Defaults to `level`. */
  tone?: AmountTone;
  /**
   * The value whose sign decides the tone, when that is not the displayed
   * value. Spending is the case: a fall is good, so a negative delta takes the
   * success tone. Ignored in privacy mode, where every tone falls back to
   * `level`.
   */
  toneValue?: number;
  /** Append the ISO code in muted ink — for multi-currency surfaces. */
  showCode?: boolean;
  /** Force a leading `+` on positives. Deltas usually want this. */
  signed?: boolean;
  className?: string;
  /** Overrides the locale from context. Mostly for tests. */
  locale?: string;
  /**
   * Fraction digits, when a surface genuinely wants something other than the
   * currency's own (2 for EUR, 0 for JPY, 3 for KWD): whole-euro budget columns
   * and unit prices are the usual cases. Passing only
   * `maximumFractionDigits: 0` also pulls the minimum down, since asking for no
   * decimals and getting `€1,250.00` is never what was meant.
   */
  minimumFractionDigits?: number;
  maximumFractionDigits?: number;
}

export function Amount({
  value,
  currency = "EUR",
  tone = "level",
  toneValue,
  showCode = false,
  signed = false,
  className,
  locale: localeProp,
  minimumFractionDigits,
  maximumFractionDigits,
}: AmountProps) {
  const contextLocale = useLocale();
  const locale = normalizeFinancialLocale(localeProp ?? contextLocale);
  const { hidden } = usePrivacyMode();
  const t = useTranslations("privacy-mode");

  if (hidden && value !== null && value !== undefined && !Number.isNaN(value)) {
    return (
      <span className={cn(getAmountClassName(), className)} data-amount-hidden="">
        <span aria-hidden="true" className="select-none">
          {maskMoneyParts(isCurrencyCode(currency) ? currency : null, locale).map(
            (part, index) =>
              part.type === "currency" ? (
                <span key={index} className="text-muted-foreground">
                  {part.value}
                </span>
              ) : (
                part.value
              ),
          )}
        </span>
        <span className="sr-only">{t("hidden-amount")}</span>
      </span>
    );
  }

  if (value === null || value === undefined || Number.isNaN(value)) {
    return (
      <span
        className={cn(
          "text-muted-foreground",
          FINANCIAL_VALUE_LAYOUT,
          className,
        )}
      >
        —
      </span>
    );
  }

  const digits = currencyFractionDigits(currency, {
    minimumFractionDigits,
    maximumFractionDigits,
  });
  // A zero shown with a minus ("−€0.00") reads as money out: a negated 0, or an
  // amount smaller than the last digit shown, displays as an unsigned zero.
  const shown =
    Math.round(Math.abs(value) * 10 ** digits.maximumFractionDigits) === 0
      ? 0
      : value;

  const parts = new Intl.NumberFormat(locale, {
    ...(isCurrencyCode(currency)
      ? { style: "currency" as const, currency }
      : { style: "decimal" as const }),
    ...digits,
    signDisplay: signed ? ("exceptZero" as const) : ("auto" as const),
  }).formatToParts(shown);

  return (
    <span className={cn(TONE_CLASS[tone](toneValue ?? shown), className)}>
      {parts.map((part, index) =>
        part.type === "minusSign" ? (
          // U+2212, not the hyphen-minus Intl returns: a minus sign is as wide
          // as a plus and sits on the figure's centre line.
          TRUE_MINUS
        ) : part.type === "currency" ? (
          <span key={index} className="text-muted-foreground">
            {part.value}
          </span>
        ) : part.type === "group" && part.value === "\u00a0" ? (
          // A space between thousands takes a whole character in the mono face
          // and splits the figure in two; tightened, it reads as one number.
          // French uses U+202F, which is already narrow: tightened, it is gone.
          <span key={index} className="tracking-[-0.35em]">
            {part.value}
          </span>
        ) : (
          part.value
        ),
      )}
      {showCode && isCurrencyCode(currency) ? (
        <>
          {" "}
          <span className="text-muted-foreground text-[0.9em]">{currency}</span>
        </>
      ) : null}
    </span>
  );
}

export default Amount;
