"use client";

import { useState } from "react";

import useTransactionMerchants, {
  type TransactionMerchant,
} from "@/lib/api/account/useTransactionMerchants";
import { useDebouncedValue } from "@/lib/hooks/use-debounced-value";

/** The most merchants the API returns for one search. */
export const REPORT_MERCHANT_PAGE_SIZE = 50;
const SEARCH_DEBOUNCE_MS = 300;
/** What the API accepts as a merchant key; a link can carry anything. */
const MERCHANT_KEY = /^[1-9]\d*$/;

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
 * from one search keeps its name in the chips and stays listed, ticked, in the next. Merchants
 * picked before any search named them (a report link, a reload) are asked for by key.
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

  const page = query.data?.transactionMerchants;
  const [names, setNames] = useState<ReadonlyMap<string, string>>(
    () => new Map(),
  );
  const merchants = (page ?? []).map((merchant) => ({
    key: toKey(merchant),
    name: merchant.name,
  }));
  const nameOf = (key: string) =>
    names.get(key) ?? merchants.find((merchant) => merchant.key === key)?.name;

  // Picked merchants no answer has named yet are asked for by key, once: a key joins the request
  // when it goes out, so an answer naming it first (the default page) asks nothing again. A key the
  // API leaves out (deleted since, or not this viewer's to see), or one that is no merchant key at
  // all (the API would refuse the whole request), stays unnamed: its chip shows the key.
  const [askedKeys, setAskedKeys] = useState<readonly string[]>([]);
  // One request names at most a page of merchants; picks past that keep their keys.
  const toAsk = selectedKeys
    .filter(
      (key) =>
        MERCHANT_KEY.test(key) &&
        nameOf(key) === undefined &&
        !askedKeys.includes(key),
    )
    .slice(0, REPORT_MERCHANT_PAGE_SIZE - askedKeys.length);
  if (toAsk.length > 0) setAskedKeys([...askedKeys, ...toAsk]);
  const lookup = useTransactionMerchants(
    { keys: askedKeys.join(","), limit: REPORT_MERCHANT_PAGE_SIZE },
    { enabled: askedKeys.length > 0 },
  );

  // Learn the names in each answer as it arrives (state adjusted during render, not in an effect),
  // including one already cached when the page opens.
  const looked = lookup.data?.transactionMerchants;
  const [learned, setLearned] = useState<{
    page?: TransactionMerchant[];
    looked?: TransactionMerchant[];
  }>({});
  if (page !== learned.page || looked !== learned.looked) {
    setLearned({ page, looked });
    const answered = [...(page ?? []), ...(looked ?? [])];
    if (
      answered.some((merchant) => names.get(toKey(merchant)) !== merchant.name)
    ) {
      setNames(
        new Map([
          ...names,
          ...answered.map(
            (merchant) => [toKey(merchant), merchant.name] as const,
          ),
        ]),
      );
    }
  }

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
