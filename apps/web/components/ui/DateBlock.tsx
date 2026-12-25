"use client";

import { useLocale } from "next-intl";

import { cn } from "@/lib/utils";

/**
 * A date at the start of a row: the day large, its short month under it, so a
 * list can be scanned by day. Read out as one date.
 */
export function DateBlock({
  date,
  tone = "default",
  className,
}: {
  /** In local time (`transactionDisplayDate` for a transaction's own date). */
  date: Date;
  tone?: "default" | "overdue";
  className?: string;
}) {
  const locale = useLocale();
  if (Number.isNaN(date.getTime())) return null;

  return (
    <time
      dateTime={`${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`}
      className={cn(
        "flex w-9 shrink-0 flex-col items-center",
        tone === "overdue" ? "text-destructive-text" : "text-foreground",
        className,
      )}
    >
      <span className="text-xl leading-6 font-semibold tabular-nums">
        {date.getDate()}
      </span>{" "}
      <span
        className={cn(
          "text-xs",
          tone === "default" && "text-muted-foreground",
        )}
      >
        {new Intl.DateTimeFormat(locale, { month: "short" }).format(date)}
      </span>
    </time>
  );
}
