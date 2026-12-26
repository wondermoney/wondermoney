import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/** One subject about a listed company: a title over its figures, ruled like every other section. */
export function MarketPanel({
  title,
  children,
  className,
}: {
  title?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={cn("border-border min-w-0 border-t pt-6 sm:pt-8", className)}
    >
      {title ? (
        <h2 className="text-foreground mb-6 text-lg font-semibold tracking-tight">
          {title}
        </h2>
      ) : null}
      {children}
    </section>
  );
}
