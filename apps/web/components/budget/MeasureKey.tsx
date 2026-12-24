"use client";

import { useTranslations } from "next-intl";

import { cn } from "@/lib/utils";

/** What the measure's marks mean, once, under a table with a line past its plan. */
export function MeasureKey({ className }: { className?: string }) {
  const t = useTranslations("budgetPage");
  return (
    <ul
      className={cn(
        "text-muted-foreground flex flex-wrap gap-x-6 gap-y-2 text-xs",
        className,
      )}
      aria-label={t("key-label")}
    >
      <li className="inline-flex items-center gap-2">
        <span aria-hidden="true" className="bg-foreground h-3.5 w-0.5" />
        {t("key-plan")}
      </li>
      <li className="inline-flex items-center gap-2">
        <span aria-hidden="true" className="bg-chart-1 h-2.5 w-4 rounded-sm" />
        {t("key-spent")}
      </li>
      <li className="inline-flex items-center gap-2">
        <span
          aria-hidden="true"
          className="ring-destructive-text h-2.5 w-4 rounded-sm bg-[repeating-linear-gradient(135deg,var(--destructive-text)_0_3px,transparent_3px_6px)] ring-1 ring-inset"
        />
        {t("key-over")}
      </li>
    </ul>
  );
}
