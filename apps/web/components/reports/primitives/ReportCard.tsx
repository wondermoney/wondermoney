import * as React from "react";

import { cn } from "@/lib/utils";

/** A report's table sits on the page margin, under the section's rule. */
export const REPORT_TABLE_CLASS =
  "sm:[&_td:first-child]:pl-0 sm:[&_td:last-child]:pr-0 sm:[&_th:first-child]:pl-0 sm:[&_th:last-child]:pr-0 max-sm:[&_tbody_tr]:px-0";

interface ReportCardProps extends Omit<
  React.HTMLAttributes<HTMLDivElement>,
  "title"
> {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  headerActions?: React.ReactNode;
  footer?: React.ReactNode;
}

/**
 * One report as a ruled section of the page: a hairline above its heading
 * instead of a card around it, with the heading of every other page's
 * sections. Each report is a labelled region with a real `h2`.
 *
 * `subtitle` is for a report whose title does not say how it counts, not for
 * describing the chart.
 */
export function ReportCard({
  title,
  subtitle,
  headerActions,
  footer,
  children,
  className,
  ...props
}: ReportCardProps) {
  const titleId = React.useId();

  return (
    <section
      role="region"
      aria-labelledby={titleId}
      className={cn(
        "border-border flex min-w-0 flex-col border-t pt-6 sm:pt-8",
        className,
      )}
      {...props}
    >
      {/* `flex-wrap` + a basis on the title: the actions are `shrink-0`, so
          without a wrap the title column is whatever width is left over. The
          actions drop to their own line instead of starving the title. */}
      <div className="mb-6 flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h2
            id={titleId}
            className="text-foreground text-lg font-semibold tracking-tight"
          >
            {title}
          </h2>
          {subtitle ? (
            <p className="text-muted-foreground max-w-prose text-sm">{subtitle}</p>
          ) : null}
        </div>
        {headerActions ? (
          <div className="flex min-w-0 items-center gap-x-4">
            {headerActions}
          </div>
        ) : null}
      </div>
      <div className="flex-1">{children}</div>
      {footer ? <div className="pt-4">{footer}</div> : null}
    </section>
  );
}
