"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import type { ReactNode } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type {
  InstallmentOccurrence,
  RecurringOccurrence,
  RecurringOccurrenceStatus,
} from "@/lib/api/recurring/useRecurringOccurrences";
import { cn } from "@/lib/utils";
import {
  calendarDays,
  dayTotal,
  groupOccurrencesByDay,
  monthLabel,
  shiftMonth,
  weekdayLabels,
} from "@/lib/utils/recurring-calendar";
import { useFormatCurrency } from "@/lib/utils/useFormatCurrency";

export interface RecurringMonthCalendarLabels {
  previousMonth: string;
  nextMonth: string;
  today: string;
  emptyDay: ReactNode;
  loading: ReactNode;
  status: Record<RecurringOccurrenceStatus, string>;
  paymentCount: (count: number) => string;
  /** Names an installment's "n/N" for assistive tech, e.g. "Installment 3 of 12". */
  installment?: (installmentNumber: number, installmentCount: number) => string;
}

export interface RecurringMonthCalendarProps {
  /** The visible month as `YYYY-MM`. */
  month: string;
  /** The selected day as `YYYY-MM-DD`. */
  selectedDay: string;
  /** Today as `YYYY-MM-DD`, so the grid can mark it without reading the clock. */
  today: string;
  items: readonly RecurringOccurrence[];
  /** Card installments scheduled in the visible range, shown beside the bills as "n/N". */
  installments?: readonly InstallmentOccurrence[];
  isLoading?: boolean;
  locale?: string;
  labels: RecurringMonthCalendarLabels;
  onSelectDay: (day: string) => void;
  onMonthChange: (month: string) => void;
  onToday: () => void;
  className?: string;
}

const badgeVariants: Record<
  RecurringOccurrenceStatus,
  "destructive" | "muted" | "outline" | "secondary" | "warning"
> = {
  due: "warning",
  overdue: "destructive",
  paid: "secondary",
  projected: "outline",
};

const isCurrencyCode = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Z]{3}$/.test(value);

const dayNumber = (day: string) => Number(day.slice(8, 10));

interface CalendarItem {
  key: string;
  name: string;
  /** An ISO timestamp, as `groupOccurrencesByDay` reads it. */
  date: string;
  expectedAmount: number | null;
  currency: string | null;
  status: RecurringOccurrenceStatus;
  installment: { number: number; count: number } | null;
}

/** Bills and card installments as one kind of calendar entry. */
export function calendarItems(
  items: readonly RecurringOccurrence[],
  installments: readonly InstallmentOccurrence[] = [],
): CalendarItem[] {
  return [
    ...items.map((item, index) => ({
      key: `${item.seriesKey}-${item.date}-${index}`,
      name: item.name,
      date: item.date,
      expectedAmount: item.expectedAmount,
      currency: item.currency,
      status: item.status,
      installment: null,
    })),
    ...installments.map((installment) => ({
      key: `installment-${installment.installmentPlanKey}-${installment.installmentNumber}`,
      name: installment.name,
      // A calendar day: UTC midnight reads as date-only, so it lands on that day for everyone.
      date: `${installment.date}T00:00:00.000Z`,
      expectedAmount: installment.amount,
      currency: installment.currency,
      status: installment.status,
      installment: {
        number: installment.installmentNumber,
        count: installment.installmentCount,
      },
    })),
  ];
}

export function RecurringMonthCalendar({
  month,
  selectedDay,
  today,
  items,
  installments,
  isLoading = false,
  locale,
  labels,
  onSelectDay,
  onMonthChange,
  onToday,
  className,
}: RecurringMonthCalendarProps) {
  const formatMoney = useFormatCurrency();
  const days = calendarDays(month);
  const grouped = groupOccurrencesByDay(calendarItems(items, installments));
  const selectedItems = grouped.get(selectedDay) ?? [];
  const formatDay = (day: string, options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(locale, options).format(
      new Date(`${day}T00:00:00`),
    );
  const totalLabelOf = (dayItems: CalendarItem[]) => {
    const total = dayTotal(dayItems);
    return total.amount !== null && isCurrencyCode(total.currency)
      ? formatMoney(total.amount, total.currency)
      : labels.paymentCount(total.count);
  };
  const selectedLabel = formatDay(selectedDay, {
    day: "numeric",
    month: "long",
    weekday: "long",
  });

  return (
    <div className={className}>
      <div className="mb-2 flex items-center gap-1">
        <p className="mr-auto text-sm font-medium">
          {monthLabel(month, locale)}
        </p>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="min-h-11 sm:min-h-9"
          onClick={onToday}
        >
          {labels.today}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-11 sm:size-9"
          aria-label={labels.previousMonth}
          onClick={() => onMonthChange(shiftMonth(month, -1))}
        >
          <ChevronLeft className="size-4" aria-hidden="true" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-11 sm:size-9"
          aria-label={labels.nextMonth}
          onClick={() => onMonthChange(shiftMonth(month, 1))}
        >
          <ChevronRight className="size-4" aria-hidden="true" />
        </Button>
      </div>

      <div className="text-muted-foreground grid grid-cols-7 text-xs">
        {weekdayLabels(locale).map((weekday) => (
          <span key={weekday} className="truncate py-2 text-center">
            {weekday}
          </span>
        ))}
      </div>

      <div className="grid grid-cols-7">
        {days.map((day) => {
          const dayItems = grouped.get(day) ?? [];
          const inMonth = day.slice(0, 7) === month;
          const isSelected = day === selectedDay;
          const isToday = day === today;
          const hasOverdue = dayItems.some((item) => item.status === "overdue");
          const hasDue = dayItems.some((item) => item.status === "due");

          return (
            <button
              key={day}
              type="button"
              aria-label={`${formatDay(day, { day: "numeric", month: "long", year: "numeric" })}${dayItems.length ? `: ${[...new Set([labels.paymentCount(dayItems.length), totalLabelOf(dayItems)])].join(", ")}` : ""}`}
              aria-current={isToday ? "date" : undefined}
              aria-pressed={isSelected}
              title={dayItems.map((item) => item.name).join(", ") || undefined}
              className={cn(
                "flex h-11 min-w-0 flex-col items-center justify-center gap-1 rounded-lg text-sm tabular-nums transition-colors",
                "hover:bg-muted focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-hidden",
                inMonth ? "text-foreground" : "text-muted-foreground",
                dayItems.length > 0 && inMonth && "font-semibold",
                isToday && "text-primary font-semibold",
                isSelected && "bg-primary/10",
              )}
              onClick={() => onSelectDay(day)}
            >
              {dayNumber(day)}
              {/* The dot's place is kept on every day, so the numbers line up. */}
              <span
                aria-hidden="true"
                className={cn(
                  "size-1.5 rounded-full",
                  dayItems.length === 0
                    ? "bg-transparent"
                    : hasOverdue
                      ? "bg-destructive-text"
                      : hasDue
                        ? "bg-warning-text"
                        : "bg-primary",
                )}
              />
            </button>
          );
        })}
      </div>

      <div className="border-border mt-4 border-t pt-4">
        <div className="flex items-baseline justify-between gap-4">
          <h3 className="text-sm font-medium">{selectedLabel}</h3>
          {!isLoading && selectedItems.length > 1 ? (
            <span className="text-muted-foreground text-sm">
              {totalLabelOf(selectedItems)}
            </span>
          ) : null}
        </div>
        {isLoading ? (
          <p className="text-muted-foreground mt-2 text-sm">{labels.loading}</p>
        ) : selectedItems.length === 0 ? (
          <p className="text-muted-foreground mt-2 text-sm">
            {labels.emptyDay}
          </p>
        ) : (
          <ul className="divide-border divide-y">
            {selectedItems.map((item) => (
              <li
                key={item.key}
                className="flex items-center justify-between gap-3 py-3"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span className="truncate text-sm">{item.name}</span>
                  {item.installment ? (
                    <span className="text-muted-foreground shrink-0 font-mono text-xs tabular-nums">
                      <span aria-hidden={labels.installment ? true : undefined}>
                        {item.installment.number}/{item.installment.count}
                      </span>
                      {labels.installment ? (
                        <span className="sr-only">
                          {labels.installment(
                            item.installment.number,
                            item.installment.count,
                          )}
                        </span>
                      ) : null}
                    </span>
                  ) : null}
                  <Badge variant={badgeVariants[item.status]}>
                    {labels.status[item.status]}
                  </Badge>
                </div>
                <span className="shrink-0 font-mono text-sm tabular-nums">
                  {item.expectedAmount !== null && isCurrencyCode(item.currency)
                    ? formatMoney(item.expectedAmount, item.currency)
                    : "—"}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
