"use client";

import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";

import DatePickerWithRange, {
  type DateRangePresetItem,
} from "@/components/ui/DatePickerRange";
import { cn } from "@/lib/utils";
import { formatShortDateForLocale } from "@/lib/utils/formatDate";

import {
  type DateRangePreset,
  type DateRangeValue,
  detectPresetForRange,
  getPresetDateRange,
} from "./useReportFilters";

interface DateRangePickerProps {
  value: DateRangeValue;
  onChange: (range: DateRangeValue) => void;
  className?: string;
}

/** The earliest month the calendar shows. */
const REPORT_CALENDAR_START = new Date(2000, 0, 1);

const REPORT_PRESET_KEYS: readonly DateRangePreset[] = [
  "last3Months",
  "thisMonth",
  "lastMonth",
  "last6Months",
  "last12Months",
  "allTime",
];

/**
 * Report-specific date range picker wrapping the shared `ui/DatePickerRange`
 * with the reports preset list and `input`-variant trigger.
 */
export function DateRangePicker({
  value,
  onChange,
  className,
}: DateRangePickerProps) {
  const t = useTranslations("reports.filters");
  const locale = useLocale();
  const [isOpen, setIsOpen] = useState(false);

  const presets: DateRangePresetItem[] = REPORT_PRESET_KEYS.map((preset) => ({
    key: preset,
    label: t(`preset.${preset}`),
    range: getPresetDateRange(preset),
  }));

  const activePreset = detectPresetForRange(value);
  const formatDay = (date: Date) =>
    formatShortDateForLocale(date, locale, { alwaysShowYear: true });
  const displayLabel =
    activePreset === "custom"
      ? `${formatDay(value.from)} – ${formatDay(value.to)}`
      : t(`preset.${activePreset}` as const);

  return (
    <DatePickerWithRange
      value={{ from: value.from, to: value.to }}
      presets={presets}
      activePresetKey={activePreset === "custom" ? null : activePreset}
      presetHeading={t("dateRange")}
      triggerVariant="input"
      triggerClassName={cn("justify-start px-3 text-left", className)}
      ariaLabel={`${t("dateRange")}: ${displayLabel}`}
      displayLabel={displayLabel}
      showChevron
      // The API limits how long a range is (`MAX_REPORT_RANGE_DAYS`), not how
      // far back it starts, so any short range since 2000 can be picked; a
      // longer one is clamped by `buildReportFilters`.
      startMonth={REPORT_CALENDAR_START}
      endMonth={new Date()}
      open={isOpen}
      onOpenChange={setIsOpen}
      onPresetSelect={(preset) => {
        onChange(getPresetDateRange(preset.key as DateRangePreset));
        if (preset.key !== "allTime") {
          setIsOpen(false);
        }
      }}
      onSelect={(range) => {
        if (range?.from && range?.to) {
          onChange({ from: range.from, to: range.to });
        }
      }}
    />
  );
}
