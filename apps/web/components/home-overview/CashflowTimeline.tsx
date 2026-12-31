"use client";

import { useLocale, useTranslations } from "next-intl";

import { useFormatReportAmount } from "@/components/reports/primitives/useFormatReportAmount";
import { Colon } from "@/components/ui/Marks";
import { formatMonthName } from "@/lib/home/month-overview";
import type { TimelineDay } from "@/lib/home/timeline";
import { cn } from "@/lib/utils";

/** Columns two labels on the same side need between them. */
const LABEL_GAP = 9;

type Side = "moneyIn" | "moneyOut" | "due";

/** The day with the most of one kind, or -1 when there is none. */
function peak(days: TimelineDay[], side: Side): number {
  let best = -1;
  days.forEach((day, index) => {
    if (day[side] > (best < 0 ? 0 : days[best][side])) best = index;
  });
  return best;
}

/**
 * Money in above the line and money out below it, day by day, with today
 * marked: solid is done, dashed is still to pay. Only the largest of each kind
 * carries its figure; every day's figures are in its tooltip and in the list
 * read out to assistive tech.
 */
export function CashflowTimeline({
  days,
  currency,
}: {
  days: TimelineDay[];
  currency: string | undefined;
}) {
  const t = useTranslations("homeOverview.timeline");
  const locale = useLocale();
  const formatAmount = useFormatReportAmount();
  const money = (value: number) =>
    formatAmount(value, currency, {
      maximumFractionDigits: 0,
      notation: "standard",
    });

  const mostIn = Math.max(0, ...days.map((day) => day.moneyIn));
  const mostOut = Math.max(0, ...days.map((day) => day.moneyOut + day.due));
  // Both sides share one scale; a side with little on it keeps room for a bar.
  const span = mostIn + mostOut || 1;
  const zero = Math.min(Math.max((mostIn / span) * 100, 15), 70);
  const unit = Math.min(
    mostIn > 0 ? zero / mostIn : Infinity,
    mostOut > 0 ? (100 - zero) / mostOut : Infinity,
  );
  const height = (value: number) => `max(3px, ${value * unit}%)`;
  const centre = (index: number) => ((index + 0.5) / days.length) * 100;

  const inPeak = peak(days, "moneyIn");
  const outPeak = peak(days, "moneyOut");
  const duePeak = peak(days, "due");
  const labels = [
    { index: inPeak, side: "moneyIn" as const, text: "+" },
    { index: outPeak, side: "moneyOut" as const, text: "\u2212" },
    {
      index:
        outPeak >= 0 && duePeak - outPeak < LABEL_GAP ? -1 : duePeak,
      side: "due" as const,
      text: "\u2212",
    },
  ].filter(({ index }) => index >= 0);

  const todayIndex = days.findIndex((day) => day.isToday);
  const dateOf = (day: TimelineDay) =>
    new Intl.DateTimeFormat(locale, { day: "numeric", month: "long" }).format(
      day.date,
    );
  const describe = (day: TimelineDay) =>
    [
      day.moneyIn > 0 ? t("day-in", { amount: money(day.moneyIn) }) : null,
      day.moneyOut > 0 ? t("day-out", { amount: money(day.moneyOut) }) : null,
      day.due > 0 ? t("day-due", { amount: money(day.due) }) : null,
    ]
      .filter(Boolean)
      .join(", ");

  return (
    <div>
      {/* Room above for the today tag, and at both ends for the figures. */}
      <div className="relative h-56 pt-8 pb-6" aria-hidden="true">
        <div className="relative h-full">
          <div className="absolute inset-0 flex">
            {days.map((day) => {
              const text = describe(day);
              return (
                <div
                  key={day.date.getTime()}
                  className={cn(
                    "relative flex-1",
                    text && "hover:bg-muted rounded-sm",
                  )}
                  title={text ? `${dateOf(day)}: ${text}` : undefined}
                >
                  {day.moneyIn > 0 ? (
                    <span
                      className="bg-success-text absolute inset-x-px mx-auto max-w-4.5 rounded-t-sm"
                      style={{
                        bottom: `${100 - zero}%`,
                        height: height(day.moneyIn),
                      }}
                    />
                  ) : null}
                  {day.moneyOut > 0 ? (
                    <span
                      className="bg-chart-1 absolute inset-x-px mx-auto max-w-4.5 rounded-b-sm"
                      style={{ top: `${zero}%`, height: height(day.moneyOut) }}
                    />
                  ) : null}
                  {day.due > 0 ? (
                    <span
                      className="border-chart-1 absolute inset-x-px mx-auto max-w-4.5 rounded-b-sm border border-t-0 border-dashed"
                      style={{
                        top: `${zero + day.moneyOut * unit}%`,
                        height: height(day.due),
                      }}
                    />
                  ) : null}
                </div>
              );
            })}
          </div>
          <span
            className="bg-foreground absolute inset-x-0 h-0.5 -translate-y-1/2"
            style={{ top: `${zero}%` }}
          />
          {days.map((day, index) =>
            index > 0 && day.date.getDate() === 1 ? (
              <span
                key={day.date.getTime()}
                className="border-foreground text-muted-foreground absolute border-l pl-1.5 text-xs capitalize"
                style={{
                  left: `${(index / days.length) * 100}%`,
                  bottom: `${100 - zero}%`,
                }}
              >
                {formatMonthName(day.date, locale)}
              </span>
            ) : null,
          )}
          <span
            className="bg-foreground absolute -top-2 bottom-0 w-px"
            style={{ left: `${centre(todayIndex)}%` }}
          />
          <span
            className="bg-foreground text-background absolute -top-8 -translate-x-1/2 rounded-sm px-2 py-0.5 text-xs font-medium whitespace-nowrap"
            style={{ left: `clamp(2.5rem, ${centre(todayIndex)}%, calc(100% - 2.5rem))` }}
          >
            {t("today", { day: days[todayIndex].date.getDate() })}
          </span>
          {labels.map(({ index, side, text }) => {
            const value = days[index][side];
            const above = side === "moneyIn";
            const depth = above ? value : days[index].moneyOut + days[index].due;
            // Beside the bar, on the side away from today.
            const before = index <= todayIndex;
            return (
              <span
                key={side}
                className={cn(
                  // On the page's colour: the today line runs behind a figure it meets, not through it.
                  "bg-background absolute font-mono text-xs whitespace-nowrap",
                  above
                    ? "text-success-text"
                    : "text-muted-foreground pt-1",
                )}
                style={{
                  ...(above
                    ? { top: `${zero - depth * unit}%` }
                    : { top: `${zero + depth * unit}%` }),
                  ...(above
                    ? before && index >= 5
                      ? { right: `${100 - (index / days.length) * 100 + 0.5}%` }
                      : { left: `${((index + 1) / days.length) * 100 + 0.5}%` }
                    : index > days.length - 6
                      ? { right: 0 }
                      : before && index >= 5
                        ? {
                            // Ends with its bar, short of today's line.
                            right: `${100 - ((index + (index === todayIndex ? 0.4 : 1)) / days.length) * 100}%`,
                          }
                      : { left: `${(index / days.length) * 100}%` }),
                }}
              >
                {text}
                {money(value)}
              </span>
            );
          })}
        </div>
      </div>
      <ul className="sr-only" aria-label={t("list-label")}>
        {days.map((day) => {
          const text = describe(day);
          return text ? (
            <li key={day.date.getTime()}>
              {dateOf(day)}<Colon /> {text}
            </li>
          ) : null;
        })}
      </ul>
    </div>
  );
}

/** What the timeline's marks mean. */
export function TimelineKey({ withDue }: { withDue: boolean }) {
  const t = useTranslations("homeOverview.timeline");
  return (
    <ul className="flex flex-wrap justify-end gap-x-4 text-xs">
      <li className="flex items-center gap-2">
        <span aria-hidden="true" className="bg-success-text size-3 rounded-sm" />
        {t("in")}
      </li>
      <li className="flex items-center gap-2">
        <span aria-hidden="true" className="bg-chart-1 size-3 rounded-sm" />
        {t("out")}
      </li>
      {withDue ? (
        <li className="flex items-center gap-2">
          <span
            aria-hidden="true"
            className="border-chart-1 size-3 rounded-sm border border-dashed"
          />
          {t("due")}
        </li>
      ) : null}
    </ul>
  );
}
