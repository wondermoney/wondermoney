"use client";

import { useTranslations } from "next-intl";

import { MultiSelect } from "./MultiSelect";
import type { ReportMerchantSearch } from "./useReportMerchantSearch";

interface MerchantMultiSelectProps {
  /** The household's merchants, searched on the server: any of them can be found and picked. */
  merchantSearch: ReportMerchantSearch;
  selected: string[];
  onChange: (selected: string[]) => void;
  className?: string;
}

export function MerchantMultiSelect({
  merchantSearch,
  selected,
  onChange,
  className,
}: MerchantMultiSelectProps) {
  const t = useTranslations("reports.filters");
  const tCommon = useTranslations("reports.common");
  const toOption = (merchant: { key: string; name: string }) => ({
    value: merchant.key,
    label: merchant.name,
  });

  return (
    <MultiSelect
      label={t("merchants")}
      options={merchantSearch.merchants.map(toOption)}
      selected={selected}
      onChange={onChange}
      placeholder={t("placeholder.allMerchants")}
      searchPlaceholder={t("placeholder.searchMerchants")}
      className={className}
      serverSearch={{
        value: merchantSearch.term,
        onValueChange: merchantSearch.setTerm,
        selectedOptions: merchantSearch.selectedMerchants.map(toOption),
        isLoading: merchantSearch.isLoading,
        isError: merchantSearch.isError,
        onRetry: merchantSearch.retry,
        loadingText: tCommon("loading"),
        errorText: t("merchantsUnavailable"),
        retryText: tCommon("retry"),
      }}
    />
  );
}
