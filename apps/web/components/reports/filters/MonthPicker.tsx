"use client";

import { useLocale } from "next-intl";

import { Label } from "@/components/ui/Label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/Select";

/**
 * A calendar month (`YYYY-MM`) picker for the month-comparison report.
 *
 * The report compares two named months rather than the page's shared date
 * range, so it owns its own two pickers. A month is a floating calendar label,
 * never an instant: the API turns it into the month's range in the viewer's
 * time zone.
 */

/** How far back the picker offers months. */
export const MONTH_PICKER_MONTHS = 36;

/** `YYYY-MM` for a date, read in the browser's calendar. */
export function monthKeyOf(date: Date): string {
  return `${date.getFullYear().toString().padStart(4, "0")}-${(date.getMonth() + 1).toString().padStart(2, "0")}`;
}

/** `monthKey` moved by `delta` months (negative moves back). */
export function shiftMonthKey(monthKey: string, delta: number): string {
  const [year, month] = monthKey.split("-").map(Number) as [number, number];
  const shifted = new Date(year, month - 1 + delta, 1);
  return monthKeyOf(shifted);
}

/** The instant `date`'s UTC wall-clock time happens at in `timezone`. */
function instantIn(timezone: string, date: Date): number {
  const wallClock = new Intl.DateTimeFormat("en-US", {
    day: "numeric",
    hour: "numeric",
    hourCycle: "h23",
    minute: "numeric",
    month: "numeric",
    second: "numeric",
    timeZone: timezone,
    year: "numeric",
  });
  const offsetAt = (instant: number) => {
    const parts = wallClock.formatToParts(instant);
    const part = (type: Intl.DateTimeFormatPartTypes) =>
      Number(parts.find((candidate) => candidate.type === type)?.value);
    return (
      Date.UTC(
        part("year"),
        part("month") - 1,
        part("day"),
        part("hour"),
        part("minute"),
        part("second"),
      ) - instant
    );
  };
  // The offset is the one in force at the answer, which a clock change can make another than the
  // first guess's.
  const guess = date.getTime() - offsetAt(date.getTime());
  const answer = date.getTime() - offsetAt(guess);
  // Where the clocks skip that time neither offset gives it: the later one is the first after it.
  return offsetAt(answer) === offsetAt(guess)
    ? answer
    : Math.max(guess, answer);
}

/**
 * The whole days a `YYYY-MM` month covers on `timezone`'s calendar, as the transaction list wants
 * them: the calendar the report's month was read in, which is not always the browser's.
 */
export function monthKeyDateRange(
  monthKey: string,
  timezone: string,
): {
  fromDate: string;
  toDate: string;
} {
  const [year, month] = monthKey.split("-").map(Number) as [number, number];
  const start = (monthIndex: number) =>
    instantIn(timezone, new Date(Date.UTC(year, monthIndex, 1)));
  return {
    fromDate: new Date(start(month - 1)).toISOString(),
    toDate: new Date(start(month) - 1).toISOString(),
  };
}

/** "August 2026", or "Aug 2026" when short, in the viewer's language. */
export function formatMonthLabel(
  monthKey: string,
  locale: string,
  month: "long" | "short" = "long",
): string {
  const [year, monthNumber] = monthKey.split("-").map(Number) as [
    number,
    number,
  ];
  try {
    return new Intl.DateTimeFormat(locale, {
      month,
      timeZone: "UTC",
      year: "numeric",
    }).format(new Date(Date.UTC(year, monthNumber - 1, 1)));
  } catch {
    return monthKey;
  }
}

/** The months the picker offers: the last {@link MONTH_PICKER_MONTHS}, newest first. */
export function monthPickerOptions(now: Date = new Date()): string[] {
  const current = monthKeyOf(now);
  return Array.from({ length: MONTH_PICKER_MONTHS }, (_, index) =>
    shiftMonthKey(current, -index),
  );
}

interface MonthPickerProps {
  id: string;
  label: string;
  value: string;
  onChange: (monthKey: string) => void;
  /** Extra months to offer, e.g. a deep-linked month older than the window. */
  extraMonths?: string[];
  className?: string;
}

export function MonthPicker({
  id,
  label,
  value,
  onChange,
  extraMonths = [],
  className,
}: MonthPickerProps) {
  const locale = useLocale();
  const options = [...new Set([...monthPickerOptions(), value, ...extraMonths])]
    .filter(Boolean)
    .sort((a, b) => b.localeCompare(a));

  return (
    <div className={className}>
      <Label htmlFor={id} className="text-muted-foreground text-xs font-medium">
        {label}
      </Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id={id} aria-label={label} className="mt-2 max-sm:px-3">
          {/* Two pickers share a phone's width, where a long month would lose its year. */}
          <SelectValue>
            <span className="sm:hidden">
              {formatMonthLabel(value, locale, "short")}
            </span>
            <span className="max-sm:hidden">
              {formatMonthLabel(value, locale)}
            </span>
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          {options.map((monthKey) => (
            <SelectItem key={monthKey} value={monthKey}>
              {formatMonthLabel(monthKey, locale)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
