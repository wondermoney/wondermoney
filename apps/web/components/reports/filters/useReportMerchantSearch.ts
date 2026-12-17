"use client";

import { useState } from "react";

import useTransactionMerchants, {
  type TransactionMerchant,
} from "@/lib/api/account/useTransactionMerchants";
import { useDebouncedValue } from "@/lib/hooks/use-debounced-value";

/** The most merchants the API returns for one search. */
export const REPORT_MERCHANT_PAGE_SIZE = 50;
const SEARCH_DEBOUNCE_MS = 300;

export interface ReportMerchant {
  key: string;
  name: string;
}

export interface ReportMerchantSearch {
  /** What the household typed in the merchant filter's search box. */
  term: string;
  setTerm: (term: string) => void;
  /** The merchants matching the last search the server answered. */
  merchants: ReportMerchant[];
  /** The picked merchants whose names are known, in the order they were picked. */
  selectedMerchants: ReportMerchant[];
  /** A merchant's name, from any search answered since the page opened. */
  nameOf: (key: string) => string | undefined;
  isLoading: boolean;
  isError: boolean;
  retry: () => void;
}

const toKey = (merchant: TransactionMerchant) =>
  merchant.transactionMerchantKey.toString();

/**
 * The Reports merchant filter's data. A household can have hundreds of merchants and the API
 * answers at most {@link REPORT_MERCHANT_PAGE_SIZE} at a time, so the search runs on the server
 * (debounced), and the names of merchants seen in earlier searches are kept: a merchant picked
 * from one search keeps its name in the chips and stays listed, ticked, in the next.
 */
export function useReportMerchantSearch(
  selectedKeys: readonly string[],
): ReportMerchantSearch {
  const [term, setTerm] = useState("");
  const trimmed = term.trim();
  const debouncedTerm = useDebouncedValue(trimmed, SEARCH_DEBOUNCE_MS);
  const query = useTransactionMerchants({
    limit: REPORT_MERCHANT_PAGE_SIZE,
    search: debouncedTerm || undefined,
  });

  // Learn the names in each page as it arrives (state adjusted during render, not in an effect).
  const page = query.data?.transactionMerchants;
  const [names, setNames] = useState<ReadonlyMap<string, string>>(
    () => new Map(),
  );
  const [namedPage, setNamedPage] = useState(page);
  if (page !== namedPage) {
    setNamedPage(page);
    if (
      page?.some((merchant) => names.get(toKey(merchant)) !== merchant.name)
    ) {
      setNames(
        new Map([
          ...names,
          ...page.map((merchant) => [toKey(merchant), merchant.name] as const),
        ]),
      );
    }
  }

  const merchants = (page ?? []).map((merchant) => ({
    key: toKey(merchant),
    name: merchant.name,
  }));
  const nameOf = (key: string) =>
    names.get(key) ?? merchants.find((merchant) => merchant.key === key)?.name;
  const selectedMerchants = selectedKeys.flatMap((key) => {
    const name = nameOf(key);
    return name === undefined ? [] : [{ key, name }];
  });

  return {
    term,
    setTerm,
    merchants,
    selectedMerchants,
    nameOf,
    isLoading: trimmed !== debouncedTerm || query.isFetching,
    isError: query.isError,
    retry: () => {
      void query.refetch();
    },
  };
}
