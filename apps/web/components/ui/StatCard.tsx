"use client";

import { type LucideIcon, TrendingDown, TrendingUp } from "lucide-react";
import type { ReactNode } from "react";

import { Amount, type AmountTone } from "@/components/ui/Amount";
import { LearningTip } from "@/components/ui/learning-tip";
import { cn } from "@/lib/utils";
import { useFormatPercentage } from "@/lib/utils/useFormatPercentage";

/**
 * A headline figure and everything needed to judge it.
 *
 * DESIGN.md § 9 rules 3, 5 and 6. A number on its own tells you a level and
 * nothing else — whether it is good, whether it moved, or how stale it is. The
 * reference never ships one alone: `Gross volume $12,198.72` sits beside
 * `August 27, 2020 $11,556.34` in muted ink at the same size, and the card
 * says when it was last updated underneath.
 *
 * So this card takes three optional companions to the figure:
 *
 * - `comparisonValue` — the same measure last period, muted and adjacent.
 * - `deltaPercent` — the signed change, as a small direction-aware chip.
 * - `helper` — provenance, definition, or unit.
 *
 * `value: null` renders an em-dash, never a zero.
 */
export interface StatCardProps {
  label: string;
  icon?: LucideIcon;
  /** The figure. `null` renders an em-dash. Ignored when `valueNode` is set. */
  value?: number | null;
  /** `null` when the currency is not known: the plain figure (`Amount`). */
  currency?: string | null;
  /** For figures that are not money — counts, ratios, labels. */
  valueNode?: ReactNode;
  /** The same measure over the previous period. Rendered muted, beside. */
  comparisonValue?: number | null;
  /** Names the baseline, e.g. "last period". Required to show a comparison. */
  comparisonLabel?: string;
  /** Signed proportion (0.12 = +12%). Rendered as a direction-aware chip. */
  deltaPercent?: number | null;
  /** Which way is good. `down` for outflow, where a fall is an improvement. */
  positiveDirection?: "up" | "down";
  /**
   * How the figure earns colour. `level` (the default) never colours by sign;
   * `threshold` marks it once it goes negative — a budget that is overspent,
   * for instance.
   */
  tone?: AmountTone;
  /** Muted line under the figure — provenance, definition, unit. */
  helper?: ReactNode;
  /**
   * How the figure is arrived at, behind a help icon beside the label.
   *
   * Deliberately icon-only: "How this is calculated" as visible text next to
   * "Monthly income" wraps the pair to two lines each inside a tile 200px
   * wide. The sentence is worth
   * having, just not competing with the label for the same row.
   */
  help?: {
    tooltip: ReactNode;
    /** Accessible name for the trigger, e.g. "How monthly income is calculated". */
    ariaLabel: string;
  };
  className?: string;
  compactOnMobile?: boolean;
}

export function StatCard({
  label,
  icon: Icon,
  value,
  currency,
  valueNode,
  comparisonValue,
  comparisonLabel,
  deltaPercent,
  positiveDirection = "up",
  tone,
  helper,
  help,
  className,
  compactOnMobile = false,
}: StatCardProps) {
  const formatPercentage = useFormatPercentage();
  const hasDelta =
    deltaPercent !== null &&
    deltaPercent !== undefined &&
    Number.isFinite(deltaPercent) &&
    deltaPercent !== 0;

  const rose = (deltaPercent ?? 0) > 0;
  const isGood = positiveDirection === "up" ? rose : !rose;
  const TrendIcon = rose ? TrendingUp : TrendingDown;

  const showComparison =
    comparisonLabel !== undefined &&
    comparisonValue !== null &&
    comparisonValue !== undefined;

  return (
    <div
      // Tighter on a phone: three of these stacked at desktop padding spend
      // more of a 390px screen on frame than on figures.
      // Direction A: a cell of a ruled stat row, not a box. The row's
      // hairlines separate the cells; the first cell sits on the margin.
      className={cn(
        "min-w-0 py-2 sm:px-6 sm:py-0 sm:first:pl-0",
        compactOnMobile && "max-sm:flex max-sm:flex-col max-sm:py-0",
        className,
      )}
    >
      <div
        className={cn(
          "flex items-center justify-between gap-2",
          compactOnMobile && "max-sm:contents",
        )}
      >
        {/* Sentence case, not letterspaced caps — § 9 density contract. */}
        <div
          className={cn(
            "text-muted-foreground flex min-w-0 items-center gap-2 text-sm",
            compactOnMobile && "max-sm:order-1 max-sm:text-xs",
          )}
        >
          {Icon ? (
            <Icon className="size-3.5 shrink-0" aria-hidden="true" />
          ) : null}
          <span className={compactOnMobile ? "sm:truncate" : "truncate"}>
            {label}
          </span>
          {help ? (
            <LearningTip
              tooltip={help.tooltip}
              ariaLabel={help.ariaLabel}
              className="text-muted-foreground shrink-0"
            >
              <span className="sr-only">{help.ariaLabel}</span>
            </LearningTip>
          ) : null}
        </div>
        {hasDelta ? (
          <div
            className={cn(
              "flex shrink-0 items-center gap-1 text-xs font-medium",
              isGood ? "text-success-text" : "text-destructive-text",
              compactOnMobile && "max-sm:order-3 max-sm:mt-1",
            )}
          >
            <TrendIcon className="size-3" aria-hidden="true" />
            <span className="tabular-nums">
              {formatPercentage(Math.abs(deltaPercent as number))}
            </span>
          </div>
        ) : null}
      </div>

      <div
        className={cn(
          "mt-2 flex flex-wrap items-baseline gap-x-2 gap-y-0.5",
          compactOnMobile && "max-sm:order-2 max-sm:mt-1",
        )}
      >
        {valueNode ?? (
          <Amount
            value={value}
            currency={currency}
            tone={tone}
            className={cn(
              "font-mono text-2xl font-medium tracking-tight",
              compactOnMobile && "max-sm:text-xl",
            )}
          />
        )}
        {showComparison ? (
          <span className="text-muted-foreground text-xs">
            <Amount
              value={comparisonValue}
              currency={currency}
              className="font-mono text-xs"
            />{" "}
            {comparisonLabel}
          </span>
        ) : null}
      </div>

      {helper ? (
        <div
          className={cn(
            "text-muted-foreground mt-0.5 text-xs",
            compactOnMobile && "max-sm:order-4",
          )}
        >
          {helper}
        </div>
      ) : null}
    </div>
  );
}

export function StatCardGrid({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        // Direction A: a ruled stat row on the canvas. Hairlines between the
        // cells (stacked on a phone, side by side from `sm`), no frame around
        // them: boxed stats cost more space than the numbers they hold.
        "divide-border grid grid-cols-2 gap-x-4 gap-y-3 [&>:last-child:nth-child(odd)]:col-span-2",
        "sm:grid-cols-3 sm:gap-0 sm:divide-x sm:[&>:last-child:nth-child(odd)]:col-span-1",
        className,
      )}
    >
      {children}
    </div>
  );
}

export default StatCard;
