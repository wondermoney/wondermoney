import type { ReactNode } from "react";

import { Amount, type AmountProps } from "@/components/ui/Amount";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/** The chart beside a page's main figure is this tall on every page. */
export const LEAD_CHART_CLASS = "h-44 lg:h-56";

/**
 * How every overview opens: its one main figure, what that figure means and how
 * it moved, up to three supporting figures, and beside them the drawing that
 * explains it. The figure sits at the same place and size on every page, so
 * moving between them only changes the number.
 */
export function PageLead({
  figure,
  children,
  stats,
  statsNote,
  aside,
  className,
}: {
  figure: ReactNode;
  /** The lines under the figure: what it covers, how it changed, what it leaves out. */
  children?: ReactNode;
  /** `LeadStat`s. */
  stats?: ReactNode;
  /** What the supporting figures cover, such as their period. */
  statsNote?: ReactNode;
  /** The chart or progress bar beside the figure. */
  aside?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "grid items-start gap-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-16",
        className,
      )}
    >
      <div className="flex min-w-0 flex-col gap-6">
        <div className="flex flex-col gap-1">
          {figure}
          {children}
        </div>
        {stats ? (
          <div className="flex flex-col gap-2">
            <dl className="flex flex-wrap gap-x-8 gap-y-4">{stats}</dl>
            {statsNote}
          </div>
        ) : null}
      </div>
      {aside ? <div className="min-w-0">{aside}</div> : null}
    </div>
  );
}

const figureSize = "text-4xl/11 sm:text-5xl/14 lg:text-6xl/17";

/** The main figure of a page. One per page. */
export function LeadFigure({
  className,
  children,
  ...amount
}: AmountProps & {
  /** A warning that belongs beside the figure, such as an unconverted total. */
  children?: ReactNode;
}) {
  return (
    <p className="flex flex-wrap items-center gap-2">
      <Amount
        {...amount}
        className={cn(
          figureSize,
          "font-mono font-medium tracking-[-0.035em]",
          className,
        )}
      />
      {children}
    </p>
  );
}

/** How the main figure moved, and since when. */
export function LeadChange({
  children,
  ...amount
}: Omit<AmountProps, "tone" | "signed" | "className"> & {
  children: ReactNode;
}) {
  return (
    <p className="flex flex-wrap items-baseline gap-x-2">
      <Amount {...amount} tone="delta" signed className="font-mono text-base" />
      <span className="text-muted-foreground text-sm">{children}</span>
    </p>
  );
}

/** A supporting figure: its label above, one size for every page. */
export function LeadStat({
  label,
  detail,
  children,
}: {
  label: ReactNode;
  /** What qualifies the figure, muted under it, such as "monthly". */
  detail?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <dt className="text-muted-foreground text-sm">{label}</dt>
      <dd className="text-foreground font-mono text-lg">
        {children}
        {detail ? (
          <span className="text-muted-foreground block font-sans text-xs">
            {detail}
          </span>
        ) : null}
      </dd>
    </div>
  );
}

export function PageLeadSkeleton({
  withAside = true,
}: {
  /** False for a page whose figure stands alone. */
  withAside?: boolean;
} = {}) {
  return (
    <PageLead
      figure={<Skeleton className={cn(figureSize, "h-lh w-72 max-w-full")} />}
      stats={
        <div className="flex gap-8" aria-hidden="true">
          <Skeleton className="h-[3.25rem] w-28" />
          <Skeleton className="h-[3.25rem] w-28" />
        </div>
      }
      aside={withAside ? <Skeleton className={LEAD_CHART_CLASS} /> : undefined}
    >
      <Skeleton className="h-5 w-56 max-w-full" />
    </PageLead>
  );
}
