import * as React from "react";
import { ChevronDown } from "lucide-react";

import { cn } from "@/lib/utils";

export type DisclosureVariant = "card" | "muted" | "plain";

export interface DisclosureProps {
  readonly summary: React.ReactNode;
  readonly children: React.ReactNode;
  readonly open?: boolean;
  readonly onToggle?: React.ReactEventHandler<HTMLDetailsElement>;
  readonly variant?: DisclosureVariant;
  readonly showChevron?: boolean;
  readonly className?: string;
  readonly summaryClassName?: string;
  readonly contentClassName?: string;
}

/**
 * The site's React disclosure (`<details>` + `<summary>`): consistent border/surface tokens,
 * instant focus ring, and rotating chevron. No other raw `<details>` is drawn in React components
 * (`disclosureUsage.test.ts` enforces this).
 */
export function Disclosure({
  summary,
  children,
  open,
  onToggle,
  variant = "card",
  showChevron = true,
  className,
  summaryClassName,
  contentClassName,
}: DisclosureProps) {
  return (
    <details
      open={open}
      onToggle={onToggle}
      className={cn(
        "group",
        variant === "card" && "rounded-card border border-border bg-background",
        variant === "muted" && "rounded-lg bg-paper-2 px-4 py-3 text-sm text-foreground",
        variant === "plain" && "text-sm",
        className,
      )}
    >
      <summary
        className={cn(
          "flex cursor-pointer list-none items-center justify-between gap-3 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 [&::-webkit-details-marker]:hidden",
          variant === "card" && "px-4 py-3 text-sm font-medium text-foreground",
          variant === "muted" && "font-medium text-foreground",
          variant === "plain" && "inline-flex items-center gap-2 font-medium text-primary hover:underline",
          summaryClassName,
        )}
      >
        <span className={cn("min-w-0", variant !== "plain" && "flex-1")}>{summary}</span>
        {showChevron && (
          <ChevronDown
            aria-hidden="true"
            className="size-4 shrink-0 text-muted-foreground transition-transform duration-150 group-open:rotate-180"
          />
        )}
      </summary>
      <div className={cn(variant === "card" && "border-t border-border px-4 py-4", contentClassName)}>
        {children}
      </div>
    </details>
  );
}
