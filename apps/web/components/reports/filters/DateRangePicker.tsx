"use client";

import { format } from "date-fns";
import { useTranslations } from "next-intl";
import { useState } from "react";

import DatePickerWithRange, {
  type DateRangePresetItem,
} from "@/components/ui/DatePickerRange";
import { cn } from "@/lib/utils";

import {
  allTimeDateRange,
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
  const [isOpen, setIsOpen] = useState(false);

  const presets: DateRangePresetItem[] = REPORT_PRESET_KEYS.map((preset) => ({
    key: preset,
    label: t(`preset.${preset}`),
    range: getPresetDateRange(preset),
  }));

  const activePreset = detectPresetForRange(value);
  const displayLabel =
    activePreset === "custom"
      ? `${format(value.from, "dd MMM yyyy")} - ${format(value.to, "dd MMM yyyy")}`
      : t(`preset.${activePreset}` as const);

  return (
    <DatePickerWithRange
      value={{ from: value.from, to: value.to }}
      presets={presets}
      activePresetKey={activePreset === "custom" ? null : activePreset}
      presetHeading={t("dateRange")}
      triggerVariant="input"
      triggerClassName={cn("justify-start px-3 text-left", className)}
      ariaLabel={t("dateRange")}
      displayLabel={displayLabel}
      showChevron
      // Nothing before "All time" can be reported on (`MAX_REPORT_RANGE_DAYS`).
      startMonth={allTimeDateRange().from}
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
