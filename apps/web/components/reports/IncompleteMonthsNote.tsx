"use client";

import { useLocale, useTranslations } from "next-intl";

import { incompleteMonths } from "@/lib/reports/incomplete-months";

/**
 * Under a month-by-month chart: names the months whose total leaves something out, once for them
 * all. Renders nothing when every month is whole.
 */
export function IncompleteMonthsNote({
  points,
}: {
  points: Array<{ date: string; isComplete?: boolean }>;
}) {
  const t = useTranslations("incomplete-months");
  const months = incompleteMonths(points, useLocale());
  if (!months) return null;

  return (
    <p role="note" className="text-muted-foreground mt-3 text-sm">
      {t("note", { months })}
    </p>
  );
}

/** Beside such a month's amount in the chart's tooltip. */
export function IncompleteMonthMark() {
  const t = useTranslations("incomplete-months");
  return <span className="text-muted-foreground"> · {t("mark")}</span>;
}
