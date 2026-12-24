"use client";

import { useLocale } from "next-intl";

import { useFormatReportAmount } from "@/components/reports/primitives/useFormatReportAmount";
import type { AccountCashflow } from "@/lib/api/account/useAccountsCashflow";
import { formatMonthName, monthBars } from "@/lib/home/month-overview";
import { cn } from "@/lib/utils";

/** Above this many months the figures over the bars would run into each other. */
const FIGURES_UP_TO = 6;

/**
 * What was left each month, money in less money out, as bars on one zero line:
 * this month solid, the months before it pale. Every bar carries its figure,
 * so nothing rests on colour; on a long range the figures go to the tooltip
 * and to assistive tech, except this month's.
 *
 * `currency` is the one the cash-flow response names; without it (an older
 * API) the figures are plain rather than in a currency they may not be in.
 */
export function MonthBars({
  months,
  currency,
  today,
  label,
}: {
  months: Array<Pick<AccountCashflow, "date" | "amount">>;
  currency: string | undefined;
  today: Date;
  /** Names the list for assistive tech. */
  label: string;
}) {
  const locale = useLocale();
  const formatAmount = useFormatReportAmount();
  const { bars, zero } = monthBars(months, today);
  const showFigures = bars.length <= FIGURES_UP_TO;

  return (
    <ul aria-label={label} className="flex items-stretch gap-2 sm:gap-4">
      {bars.map((bar) => {
        const month = formatMonthName(new Date(bar.date), locale, {
          short: true,
          utc: true,
        });
        const figure = formatAmount(bar.amount, currency, {
          notation: "standard",
          maximumFractionDigits: 0,
        });
        const figureVisible = showFigures || bar.current;
        return (
          <li
            key={bar.date}
            title={`${month} ${figure}`}
            className="flex min-w-0 flex-1 flex-col items-center gap-2"
          >
            {/* The plot is inset so a figure over the tallest bar has room. */}
            <div className="relative h-36 w-full">
              <div className="absolute inset-x-0 top-6 bottom-0">
                {bar.amount < 0 ? (
                  <span
                    aria-hidden="true"
                    className={cn(
                      "absolute inset-x-0 mx-auto max-w-14 rounded-b-sm",
                      bar.current ? "bg-primary" : "bg-primary/25",
                    )}
                    style={{ top: `${zero}%`, height: `${bar.size}%` }}
                  />
                ) : (
                  <span
                    aria-hidden="true"
                    className={cn(
                      "absolute inset-x-0 mx-auto max-w-14 rounded-t-sm",
                      bar.current ? "bg-primary" : "bg-primary/25",
                    )}
                    style={{ bottom: `${100 - zero}%`, height: `${bar.size}%` }}
                  />
                )}
                <span
                  className={cn(
                    figureVisible
                      ? "absolute left-1/2 -translate-x-1/2 pb-1 font-mono text-xs whitespace-nowrap"
                      : "sr-only",
                    bar.current
                      ? "text-foreground font-semibold"
                      : "text-muted-foreground",
                  )}
                  style={{
                    bottom: `${100 - zero + (bar.amount < 0 ? 0 : bar.size)}%`,
                  }}
                >
                  {figure}
                </span>
              </div>
            </div>
            <span
              className={cn(
                "text-xs",
                bar.current
                  ? "text-foreground font-semibold"
                  : "text-muted-foreground",
              )}
            >
              {month}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
