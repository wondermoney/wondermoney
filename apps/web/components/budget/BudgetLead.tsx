"use client";

import { zeroIfUnshown } from "@wondermoney/shared/budget-recurrence";
import { useLocale, useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { Amount } from "@/components/ui/Amount";
import { LeadFigure, LeadStat, PageLead } from "@/components/ui/PageLead";
import {
  type BudgetPace,
  budgetPace,
  type BudgetPeriod,
} from "@/lib/budget/period";
import { cn } from "@/lib/utils";
import { shareOf } from "@/lib/utils/budget";
import type { SupportedCurrencyCodes } from "@/lib/utils/currencySymbol";
import { useFormatShare } from "@/lib/utils/useFormatShare";

/**
 * The plan as one bar, with a mark where today falls in the period: spending
 * short of the mark is slower than the calendar, past it is faster.
 */
function PaceBar({
  planned,
  spent,
  available,
  currency,
  over,
  pace,
  span,
}: {
  planned: number;
  spent: number;
  available: number;
  currency: SupportedCurrencyCodes;
  over: boolean;
  pace: BudgetPace | null;
  span: "month" | "year";
}) {
  const t = useTranslations("budgetPage");
  const locale = useLocale();
  const formatShare = useFormatShare();
  const share = shareOf(spent, available);
  // Carried money and adjustments make what a month can spend more or less than its plan.
  const differs = zeroIfUnshown(available - planned, currency) !== 0;
  const width = over ? 100 : Math.min(Math.max((share ?? 0) * 100, 0), 100);
  const bold = (chunks: ReactNode) => (
    <span className="text-foreground font-mono">{chunks}</span>
  );
  const passed = pace ? pace.passed * 100 : 0;

  return (
    <div className={cn("text-muted-foreground text-sm", pace && "pt-9")}>
      <div className="relative">
        <div className="bg-border h-4 overflow-hidden rounded-full">
          <div
            data-pace-fill
            className={cn(
              "h-full rounded-full",
              over ? "bg-destructive" : "bg-chart-1",
            )}
            style={{ width: `${width}%` }}
          />
        </div>
        {pace ? (
          <div
            className="absolute -top-9 -bottom-1.5"
            style={{ left: `${passed}%` }}
          >
            <span
              // The label stays inside the bar's ends: it leans over them.
              className="bg-foreground text-background absolute top-0 rounded-sm px-2 py-0.5 text-xs font-medium whitespace-nowrap"
              style={{ transform: `translateX(-${passed}%)` }}
            >
              {t("today", {
                day: new Intl.DateTimeFormat(locale, {
                  day: "numeric",
                  ...(span === "year" ? { month: "short" } : {}),
                  timeZone: "UTC",
                }).format(pace.today),
              })}
            </span>
            <span
              aria-hidden="true"
              className="bg-foreground absolute top-7 bottom-0 w-px"
            />
          </div>
        ) : null}
      </div>
      <div className="mt-3 flex flex-wrap justify-between gap-x-6 gap-y-1">
        <span>
          {share === null
            ? t(planned > 0 ? "nothing-available" : "nothing-planned")
            : t.rich(differs ? "available-spent" : "plan-spent", {
                share: formatShare(share),
                b: bold,
              })}
        </span>
        {pace ? (
          <span>
            {t.rich(span === "year" ? "year-passed" : "month-passed", {
              share: formatShare(pace.passed),
              b: bold,
            })}
          </span>
        ) : null}
      </div>
    </div>
  );
}

/**
 * How a budget's month or year opens: what is left to spend (or how far past
 * the plan it is), what was spent and planned, and the plan as a bar against
 * the calendar. The figures are the ones the page already computes.
 */
export function BudgetLead({
  name,
  span = "month",
  planned,
  available = planned,
  spent,
  period,
  overPlanCount,
  currency,
  stats,
  children,
}: {
  /** The month's name, or the year. */
  name: string;
  span?: "month" | "year";
  planned: number;
  /** Plan plus what rollover carried in and the adjustments; what is left is measured against it. */
  available?: number;
  spent: number;
  period?: BudgetPeriod;
  /** How many lines are past their plan; absent where the page lists them. */
  overPlanCount?: number;
  currency: SupportedCurrencyCodes;
  /** More `LeadStat`s. */
  stats?: ReactNode;
  /** Notes on what the figures leave out. */
  children?: ReactNode;
}) {
  const t = useTranslations("budgetPage");
  const left = zeroIfUnshown(available - spent, currency);
  const over = left < 0;
  const pace = budgetPace(period);

  return (
    <PageLead
      figure={
        <LeadFigure
          value={Math.abs(left)}
          currency={currency}
          className={over ? "text-destructive-text" : undefined}
        />
      }
      stats={
        <>
          <LeadStat label={t("spent")}>
            <Amount value={spent} currency={currency} />
          </LeadStat>
          <LeadStat label={t("planned")}>
            <Amount value={planned} currency={currency} />
          </LeadStat>
          {overPlanCount === undefined ? null : (
            <LeadStat label={t("over-plan")}>
              {overPlanCount === 0 ? (
                <span className="font-sans">{t("over-plan-none")}</span>
              ) : (
                <span className="text-destructive-text">
                  {overPlanCount}{" "}
                  <span className="font-sans text-sm">
                    {t("over-plan-unit", { count: overPlanCount })}
                  </span>
                </span>
              )}
            </LeadStat>
          )}
          {stats}
        </>
      }
      aside={
        <PaceBar
          planned={planned}
          spent={spent}
          available={available}
          currency={currency}
          over={over}
          pace={pace}
          span={span}
        />
      }
    >
      <p className="text-muted-foreground text-sm">
        {span === "year"
          ? t(over ? "over-line-year" : "left-line-year", { year: name })
          : t(over ? "over-line" : "left-line", {
              month: name,
              days: pace?.daysLeft ?? 0,
            })}
      </p>
      {children}
    </PageLead>
  );
}
