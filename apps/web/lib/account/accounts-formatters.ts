import { isToday, isYesterday } from "date-fns";

import { formatShortDateForLocale } from "@/lib/utils/formatDate";
import { transactionDisplayDate } from "@/lib/utils/transaction-date";

/**
 * A transaction date for the accounts list, in the reader's language: "Today", "Yesterday" or a
 * short date. A date-only bank booking shows on its own date.
 */
export function formatTxDate(dateStr: string, locale: string): string {
  const date = transactionDisplayDate(dateStr);
  if (isToday(date)) return relativeDay(0, locale);
  if (isYesterday(date)) return relativeDay(-1, locale);
  return formatShortDateForLocale(date, locale);
}

/** "Today" / "Hoje" / "Hoy", capitalised as the start of a line. */
function relativeDay(offset: number, locale: string): string {
  const name = new Intl.RelativeTimeFormat(locale, { numeric: "auto" }).format(
    offset,
    "day",
  );
  return name.charAt(0).toLocaleUpperCase(locale) + name.slice(1);
}
