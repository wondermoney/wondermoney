"use client";

import { useTranslations } from "next-intl";

import {
  MultiSelect as BaseMultiSelect,
  type MultiSelectOption,
  type MultiSelectServerSearch,
} from "@/components/ui/MultiSelect";

interface ReportMultiSelectProps {
  options: MultiSelectOption[];
  selected: string[];
  onChange: (selected: string[]) => void;
  label: string;
  placeholder: string;
  searchPlaceholder?: string;
  className?: string;
  serverSearch?: MultiSelectServerSearch;
}

/**
 * Report filter wrapper around the shared `ui/MultiSelect` primitive, wiring
 * default `reports.filters` labels.
 */
export function MultiSelect({
  searchPlaceholder,
  ...props
}: ReportMultiSelectProps) {
  const t = useTranslations("reports.filters");

  return (
    <BaseMultiSelect
      {...props}
      searchPlaceholder={searchPlaceholder ?? t("placeholder.search")}
      emptyText={t("noResults")}
      clearText={t("reset")}
      formatSelectedCount={(count) => t("selected", { count })}
    />
  );
}
