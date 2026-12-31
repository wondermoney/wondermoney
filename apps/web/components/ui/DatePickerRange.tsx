"use client";

import {
  endOfMonth,
  startOfMonth,
  startOfYear,
  subDays,
  subMonths,
} from "date-fns";
import { Calendar as CalendarIcon, ChevronDown } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import type { DateRange, OnSelectHandler } from "react-day-picker";

import { Calendar } from "@/components/ui/Calendar";
import { cn } from "@/lib/utils";
import { useHydrated } from "@/lib/utils/useHydrated";

import { Button, type ButtonProps } from "./button";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";

export interface DateRangePresetItem {
  readonly key: string;
  readonly label: string;
  readonly range: DateRange;
}

export interface DatePickerWithRangeProps {
  value?: DateRange;
  compactOnMobile?: boolean;
  onSelect: OnSelectHandler<DateRange | undefined>;
  /** Optional custom preset rail; defaults to the standard transaction range presets. */
  presets?: readonly DateRangePresetItem[];
  /** Explicit active preset key when the caller computes it (otherwise matched by range dates). */
  activePresetKey?: string | null;
  /** Optional heading rendered above the preset rail. */
  presetHeading?: string;
  /** Optional handler invoked when a preset button is pressed (defaults to calling `onSelect`). */
  onPresetSelect?: (preset: DateRangePresetItem) => void;
  /** Button variant for the trigger (`"secondary"` by default). */
  triggerVariant?: ButtonProps["variant"];
  /** Extra classes on the trigger button. */
  triggerClassName?: string;
  /** Explicit accessible label on the trigger button. */
  ariaLabel?: string;
  /** Explicit visible label on the trigger button (overrides the formatted date span). */
  displayLabel?: string;
  /** Show a trailing dropdown chevron on the trigger. */
  showChevron?: boolean;
  startMonth?: Date;
  endMonth?: Date;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

const DatePickerWithRange: React.FC<DatePickerWithRangeProps> = ({
  value,
  onSelect,
  compactOnMobile = false,
  presets: customPresets,
  activePresetKey,
  presetHeading,
  onPresetSelect,
  triggerVariant = "secondary",
  triggerClassName,
  ariaLabel,
  displayLabel,
  showChevron = false,
  startMonth = new Date(2000, 0, 1),
  endMonth = new Date(2100, 11, 31),
  open,
  onOpenChange,
}) => {
  const t = useTranslations();
  const locale = useLocale();
  const hydrated = useHydrated();
  // The trigger must render the same calendar days on the server and on the
  // first browser render. Use the browser's calendar once hydration completes.
  const timeZone = hydrated ? undefined : "UTC";
  const calendarYear = (date: Date) =>
    hydrated ? date.getFullYear() : date.getUTCFullYear();
  const formatDate = (date: Date) =>
    new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone }).format(
      date,
    );

  const compactDate = (date: Date, year: boolean) =>
    new Intl.DateTimeFormat(locale, {
      day: "numeric",
      month: "short",
      timeZone,
      ...(year ? { year: "numeric" } : {}),
    }).format(date);
  const fullLabel =
    displayLabel ??
    (value?.from
      ? value.to
        ? `${formatDate(value.from)} – ${formatDate(value.to)}`
        : formatDate(value.from)
      : t("pick-date"));
  const compactLabel =
    displayLabel ??
    (value?.from
      ? value.to
        ? `${compactDate(value.from, calendarYear(value.from) !== calendarYear(value.to))} – ${compactDate(value.to, true)}`
        : compactDate(value.from, true)
      : t("pick-date"));

  /*
   * A preset rail beside the calendar. § 9 DateRangePopover.
   *
   * Picking "the last 30 days" through a two-month grid means finding today,
   * counting backwards across a month boundary, and clicking twice — for a
   * range the user could name in three words. The reference puts the named
   * ranges first and keeps the grid for the cases that have no name.
   *
   * Presets apply immediately, like a calendar click, so there is no Apply
   * step to forget.
   */
  const today = new Date();
  const defaultPresets: DateRangePresetItem[] = [
    {
      key: "date-preset-last-7-days",
      label: t("date-preset-last-7-days"),
      range: { from: subDays(today, 6), to: today },
    },
    {
      key: "date-preset-last-30-days",
      label: t("date-preset-last-30-days"),
      range: { from: subDays(today, 29), to: today },
    },
    {
      key: "date-preset-month-to-date",
      label: t("date-preset-month-to-date"),
      range: { from: startOfMonth(today), to: today },
    },
    {
      key: "date-preset-last-3-months",
      label: t("date-preset-last-3-months"),
      range: { from: startOfMonth(subMonths(today, 2)), to: endOfMonth(today) },
    },
    {
      key: "date-preset-year-to-date",
      label: t("date-preset-year-to-date"),
      range: { from: startOfYear(today), to: today },
    },
    {
      key: "date-preset-last-12-months",
      label: t("date-preset-last-12-months"),
      range: {
        from: startOfMonth(subMonths(today, 11)),
        to: endOfMonth(today),
      },
    },
  ];
  const presets = customPresets ?? defaultPresets;

  const isActivePreset = (preset: DateRangePresetItem) => {
    if (activePresetKey !== undefined) {
      return activePresetKey === preset.key;
    }
    return Boolean(
      value?.from &&
      value?.to &&
      preset.range.from &&
      preset.range.to &&
      value.from.toDateString() === preset.range.from.toDateString() &&
      value.to.toDateString() === preset.range.to.toDateString(),
    );
  };

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <Button
          id={customPresets ? undefined : "date"}
          variant={triggerVariant}
          aria-label={ariaLabel ?? fullLabel}
          title={fullLabel}
          // Default size, matching the page actions above it (Import/Add) and
          // every other form control, so the toolbar sits at one height.
          className={cn(
            // Grows with the label: "27 de ago. de 2026 – 26 de out. de 2026" ran
            // past a fixed 270px in Portuguese.
            !triggerClassName &&
              "w-auto max-w-full min-w-[270px] justify-start text-left font-normal",
            !value && "text-muted-foreground",
            compactOnMobile &&
              "max-md:h-11 max-sm:min-w-0 max-sm:flex-1 max-sm:px-2 max-sm:text-xs",
            triggerClassName,
          )}
        >
          <CalendarIcon className="icon-control" />
          <span
            className={cn(
              "truncate",
              compactOnMobile && "hidden sm:inline",
            )}
          >
            {fullLabel}
          </span>
          {compactOnMobile ? (
            <span className="sm:hidden">{compactLabel}</span>
          ) : null}
          {showChevron ? (
            <ChevronDown className="ml-auto icon-control opacity-50" />
          ) : null}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        // The presets and two months are taller than a phone, so they scroll.
        className="w-auto max-w-(--radix-popover-content-available-width) overflow-y-auto p-0"
        align="start"
      >
        <div className="flex flex-col md:flex-row">
          <div className="border-border flex shrink-0 flex-col gap-1 border-b p-2 md:border-r md:border-b-0">
            {presetHeading ? (
              <span className="text-muted-foreground px-2 py-1 text-xs font-medium">
                {presetHeading}
              </span>
            ) : null}
            {presets.map((preset) => (
              <Button
                key={preset.key}
                variant="ghost"
                size="sm"
                className={cn(
                  "justify-start font-normal",
                  isActivePreset(preset) &&
                    "bg-accent text-accent-foreground font-medium",
                )}
                onClick={() => {
                  if (onPresetSelect) {
                    onPresetSelect(preset);
                    return;
                  }
                  // react-day-picker's handler signature expects the
                  // originating day click; a preset has none, so the range
                  // itself is what matters and the rest is filled to satisfy
                  // the type.
                  onSelect?.(
                    preset.range,
                    preset.range.from as Date,
                    {},
                    {} as never,
                  );
                }}
              >
                {preset.label}
              </Button>
            ))}
          </div>
          <Calendar
            autoFocus={!customPresets}
            mode="range"
            defaultMonth={value?.from}
            selected={value}
            onSelect={onSelect}
            numberOfMonths={2}
            startMonth={startMonth}
            endMonth={endMonth}
          />
        </div>
      </PopoverContent>
    </Popover>
  );
};

export default DatePickerWithRange;
