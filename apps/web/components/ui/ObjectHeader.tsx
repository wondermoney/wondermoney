"use client";

import { ArrowLeft } from "lucide-react";
import type { ReactNode } from "react";

import { Amount } from "@/components/ui/Amount";
import { Link } from "@/components/ui/Link";
import { LeadFigure, PageLead } from "@/components/ui/PageLead";
import { cn } from "@/lib/utils";

const STATUS_DOT = {
  muted: "bg-muted-foreground",
  success: "bg-success-text",
  warning: "bg-warning-text",
};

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
  /** How the object is doing, or what comes next, beside the figure's label; the dot takes the tone. */
  status?: { label: string; tone?: keyof typeof STATUS_DOT };
  /** A second figure in another currency, muted beside the first. */
  secondaryValue?: number | null;
  secondaryCurrency?: string;
  /** Right-hand actions. */
  actions?: ReactNode;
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

export function ParentLink({
  href,
  children,
}: {
  href: string;
  children: ReactNode;
}) {
  return (
    <div className="border-border -mx-4 -mt-4 border-b px-4 lg:mx-0 lg:mt-0 lg:border-0 lg:px-0">
      <Link
        href={href}
        className="hover:text-primary lg:text-muted-foreground inline-flex min-h-11 max-w-full items-center gap-2 text-sm font-medium lg:min-h-9"
      >
        <ArrowLeft className="icon-control" aria-hidden />
        <span className="truncate">{children}</span>
      </Link>
    </div>
  );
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
  status,
  secondaryValue,
  secondaryCurrency,
  actions,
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
    <div className={cn("flex min-w-0 flex-col gap-4", className)}>
      {backHref && backLabel ? (
        <ParentLink href={backHref}>{backLabel}</ParentLink>
      ) : null}
      <header className="flex min-h-11 flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex min-w-0 items-center gap-3">
              {icon ? (
                <div className="shrink-0" aria-hidden="true">
                  {icon}
                </div>
              ) : null}
              <h1 className="text-foreground min-w-0 text-base font-medium [overflow-wrap:anywhere]">
                {title}
              </h1>
            </div>
            {badges}
          </div>
          {subtitle ? (
            <p className="text-muted-foreground text-sm">{subtitle}</p>
          ) : null}
        </div>
        {actions ? (
          <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-1 sm:gap-2">
            {actions}
          </div>
        ) : null}
      </header>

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
          {valueLabel || status ? (
            <div className="text-muted-foreground flex flex-wrap items-center gap-x-2 text-sm">
              {valueLabel ? <p>{valueLabel}</p> : null}
              {status ? (
                <p className="flex items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className={cn(
                      "size-1.5 shrink-0 rounded-full",
                      STATUS_DOT[status.tone ?? "muted"],
                    )}
                  />
                  {status.label}
                </p>
              ) : null}
            </div>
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
