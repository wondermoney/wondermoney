import type { ReactNode } from "react";

import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/**
 * A section of a page: one hairline above its title instead of a card around
 * its content, so the page reads as one statement rather than a wall of boxes.
 */
export function Section({
  id,
  title,
  aside,
  children,
  className,
  busy = false,
}: {
  id: string;
  /** True while the section's data loads, so assistive tech waits for it. */
  busy?: boolean;
  title: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      aria-labelledby={id}
      aria-busy={busy || undefined}
      className={cn("border-border min-w-0 border-t pt-6 sm:pt-8", className)}
    >
      <div className="mb-6 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2">
        <h2
          id={id}
          className="text-foreground text-lg font-semibold tracking-tight"
        >
          {title}
        </h2>
        {aside ? (
          <div className="text-muted-foreground max-w-full shrink-0 text-sm">
            {aside}
          </div>
        ) : null}
      </div>
      {children}
    </section>
  );
}

/**
 * Sections side by side under one hairline, equal halves of the page. Stacked
 * on a narrow screen, where each gets its own rule again. A column that holds
 * more than one section is a `div` around them. A section left alone takes the
 * full width, and with none there is no row.
 */
export function SectionRow({ children }: { children: ReactNode }) {
  return (
    <div className="border-border grid gap-8 border-t pt-6 empty:hidden sm:gap-12 sm:pt-8 lg:grid-cols-2 lg:gap-16 lg:has-[>:only-child]:grid-cols-1 [&_section]:border-t-0 [&_section]:pt-0 [&>*]:min-w-0 max-lg:[&>*+*]:border-border max-lg:[&>*+*]:border-t! max-lg:[&>*+*]:pt-6! sm:max-lg:[&>*+*]:pt-8!">
      {children}
    </div>
  );
}

/** What belongs in a section, and the one action that fills it. */
export function SectionEmpty({
  title,
  body,
  action,
}: {
  title: string;
  body?: string;
  action?: ReactNode;
}) {
  return (
    <div className="border-border flex flex-col items-start gap-2 border-b pb-6">
      <p className="text-foreground text-base font-medium">{title}</p>
      {body ? (
        <p className="text-muted-foreground max-w-prose text-sm">{body}</p>
      ) : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}

/** Rows of skeleton in the shape of a ruled list. */
export function RowsSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="flex flex-col" aria-hidden="true">
      {Array.from({ length: rows }, (_, index) => (
        <div
          key={index}
          className="border-border flex items-center justify-between gap-4 border-b py-3"
        >
          <Skeleton className="h-4 w-2/5" />
          <Skeleton className="h-4 w-20" />
        </div>
      ))}
    </div>
  );
}
