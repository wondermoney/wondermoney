"use client";

import { ArrowLeft } from "lucide-react";
import type { ReactNode } from "react";

import { Amount } from "@/components/ui/Amount";
import { Button } from "@/components/ui/button";
import { Link } from "@/components/ui/Link";
import { LeadFigure, PageLead } from "@/components/ui/PageLead";
import { cn } from "@/lib/utils";

/**
 * The header for a single object — an account, a goal, a budget, a payout.
 *
 * DESIGN.md § 9. The reference gives an object one header that carries
 * everything you need to identify it: where you came from, what it is, its
 * status, its key figure, and what you can do to it. `Payouts >` then
 * `$41.60 USD [Paid]`.
 *
 * This app instead titled a detail page with a name, then repeated the number
 * *below* in a separate card labelled "Account balance" — so the figure a
 * person opened the page to see was the third thing on it, in a box of its
 * own. Merging the two removes a card and puts the number where the eye
 * already is.
 *
 * The name stays the title rather than the value taking its place. Stripe's
 * payout has no name, so its amount is its identity; an account you navigated
 * to by clicking "Poupança" does have one, and replacing it with a figure
 * would lose the thing that told you that you are in the right place.
 */
export interface ObjectHeaderProps {
  /** Where this object lives. Renders a back link named after the destination. */
  backHref?: string;
  backLabel?: string;
  title: ReactNode;
  /** Institution or object mark beside the title. */
  icon?: ReactNode;
  /** Institution, description — the line under the title. */
  subtitle?: ReactNode;
  /** Status chips, shown inline with the title. */
  badges?: ReactNode;
  /** The object's key figure. `null` renders an em-dash. */
  value?: number | null;
  currency?: string;
  /** Names the figure, under it, e.g. "Account balance". */
  valueLabel?: string;
  /** A second figure in another currency, muted beside the first. */
  secondaryValue?: number | null;
  secondaryCurrency?: string;
  /** Right-hand actions. */
  actions?: ReactNode;
  /** On phones, keep actions beside the back link and the title full width. */
  mobileActionsWithBack?: boolean;
  /** As-of line — pass a <DataProvenance />. */
  provenance?: ReactNode;
  /** Lines under the figure's label that explain it, such as "Estimated". */
  note?: ReactNode;
  /** Up to three supporting `LeadStat`s, as on an overview (`PageLead`). */
  stats?: ReactNode;
  /** What those figures cover, such as their period. */
  statsNote?: ReactNode;
  /** The chart or progress bar beside the figure. */
  aside?: ReactNode;
  children?: ReactNode;
  className?: string;
}

export function ObjectHeader({
  backHref,
  backLabel,
  title,
  icon,
  subtitle,
  badges,
  value,
  currency,
  valueLabel,
  secondaryValue,
  secondaryCurrency,
  actions,
  mobileActionsWithBack = false,
  provenance,
  note,
  stats,
  statsNote,
  aside,
  children,
  className,
}: ObjectHeaderProps) {
  const hasValue = value !== undefined;

  return (
    <div
      className={cn(
        // Direction A: the object's name and its figure on the canvas, not boxed.
        "flex flex-col gap-6",
        mobileActionsWithBack && "max-sm:gap-4",
        className,
      )}
    >
      <div
        className={cn(
          "flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between",
          mobileActionsWithBack &&
            "max-sm:grid max-sm:grid-cols-[minmax(0,1fr)_auto] max-sm:items-center max-sm:gap-2",
        )}
      >
        <div
          className={cn(
            "min-w-0 space-y-1",
            mobileActionsWithBack && "max-sm:contents",
          )}
        >
          {backHref && backLabel ? (
            <Button
              asChild
              variant="ghost"
              size="sm"
              className={cn(
                "text-muted-foreground hover:text-foreground -ml-2 w-fit max-sm:min-h-11",
                mobileActionsWithBack &&
                  "max-sm:col-start-1 max-sm:row-start-1",
              )}
            >
              <Link href={backHref}>
                <ArrowLeft className="icon-control" aria-hidden="true" />
                {backLabel}
              </Link>
            </Button>
          ) : null}

          <div
            className={cn(
              "flex flex-wrap items-center gap-2",
              mobileActionsWithBack && "max-sm:col-span-2 max-sm:row-start-2",
            )}
          >
            <div className="flex min-w-0 items-center gap-3">
              {icon ? (
                <div className="shrink-0" aria-hidden="true">
                  {icon}
                </div>
              ) : null}
              <h1 className="text-foreground text-base font-medium">
                {title}
              </h1>
            </div>
            {badges}
          </div>

          {subtitle ? (
            <p
              className={cn(
                "text-muted-foreground text-sm",
                mobileActionsWithBack && "max-sm:col-span-2 max-sm:row-start-3",
              )}
            >
              {subtitle}
            </p>
          ) : null}
        </div>

        {/* The row owns the spacing so callers can pass bare buttons: a
            fragment of two buttons otherwise renders them edge to edge. */}
        {actions ? (
          <div
            className={cn(
              "flex shrink-0 flex-wrap items-center gap-2",
              mobileActionsWithBack &&
                "max-sm:col-start-2 max-sm:row-start-1 max-sm:gap-1",
            )}
          >
            {actions}
          </div>
        ) : null}
      </div>

      {hasValue ? (
        <PageLead
          className={aside ? undefined : "lg:grid-cols-1"}
          figure={
            <LeadFigure value={value} currency={currency}>
              {secondaryValue !== undefined && secondaryValue !== null ? (
                <Amount
                  value={secondaryValue}
                  currency={secondaryCurrency}
                  className="text-muted-foreground shrink-0 font-mono text-sm"
                />
              ) : null}
            </LeadFigure>
          }
          stats={stats}
          statsNote={statsNote}
          aside={aside}
        >
          {valueLabel ? (
            <p className="text-muted-foreground text-sm">{valueLabel}</p>
          ) : null}
          {provenance}
          {note}
        </PageLead>
      ) : null}

      {children}
    </div>
  );
}

export default ObjectHeader;
