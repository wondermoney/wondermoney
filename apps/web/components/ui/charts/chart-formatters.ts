import { parseISO } from "date-fns";

import { percentSignFor } from "@/components/ui/Marks";
import { isCurrencyCode } from "@/lib/utils/formatCurrency";

/**
 * Chart axis and tooltip formatters, in the reader's locale.
 *
 * Never pass `undefined` for locale: `Intl` resolves it to the *runtime's*
 * locale, which is the browser's on the client and the container's during
 * SSR — neither is the locale in the URL segment.
 *
 * Every function takes the locale explicitly. Components should reach for
 * `useChartFormatters()`, which binds it once; these raw forms exist for tests
 * and for anything outside React.
 */

export function formatCompactNumber(value: number, locale: string): string {
  return new Intl.NumberFormat(locale, {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(value);
}

/** More decimals than any tick has; `Intl` drops the ones it doesn't need. */
const EXACT_DIGITS = 10;

/**
 * The label of a line on a money axis, the one rule for every chart. It says
 * exactly where the line is, so no two lines read the same and evenly spaced
 * lines read evenly: short ("€1.05K") where two decimals are enough for that,
 * else in full ("€1,249,600"). An amount too small to shorten is grouped as the
 * amounts beside the chart are: German's own short form would write 2920.
 */
export function formatCompactCurrency(
  value: number,
  locale: string,
  currencyCode?: string,
): string {
  const style: Intl.NumberFormatOptions = isCurrencyCode(currencyCode)
    ? { style: "currency", currency: currencyCode }
    : {};
  const format = (options: Intl.NumberFormatOptions) =>
    new Intl.NumberFormat(locale, {
      ...style,
      minimumFractionDigits: 0,
      ...options,
    });
  // Ticks are sums of a step, which can leave noise in the last digits, or -0.
  const tick = Number(value.toPrecision(12)) + 0;
  const short = format({ notation: "compact", maximumFractionDigits: 2 });
  const isShort = short
    .formatToParts(tick)
    .some(({ type }) => type === "compact");
  const exact = format({
    notation: "compact",
    maximumFractionDigits: EXACT_DIGITS,
  }).format(tick);

  return isShort && short.format(tick) === exact
    ? exact
    : format({ maximumFractionDigits: EXACT_DIGITS }).format(tick);
}

/**
 * A signed percentage for a chart tooltip.
 *
 * This one was not an `Intl` call at all — it was `toFixed(2)`, so it always
 * produced a decimal *point* no matter who was reading. Same visible defect as
 * the rest of the file, different cause.
 */
export function formatPercent(value: number, locale: string): string {
  return (
    new Intl.NumberFormat(locale, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
      signDisplay: "exceptZero",
    }).format(value) + percentSignFor(locale)
  );
}

function toValidDate(value: Date | string | number): Date | null {
  const date =
    typeof value === "string"
      ? parseISO(value)
      : value instanceof Date
        ? value
        : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function formatChartDate(
  value: Date | string | number,
  locale: string,
): string {
  const date = toValidDate(value);
  return date
    ? new Intl.DateTimeFormat(locale, {
        day: "numeric",
        month: "short",
      }).format(date)
    : String(value);
}

export function formatChartMonth(
  value: Date | string | number,
  locale: string,
): string {
  const date = toValidDate(value);
  return date
    ? new Intl.DateTimeFormat(locale, { month: "short" }).format(date)
    : String(value);
}
