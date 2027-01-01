"use client";

import {
  type AutocompleteSource,
  type AutocompleteState,
  createAutocomplete,
} from "@algolia/autocomplete-core";
import type { Hit } from "@algolia/client-search";
import { useTranslations } from "next-intl";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";

import { API_ERROR_CODE, getApiErrorCode } from "@/lib/api/errors";
import { getKnownTicker } from "@/lib/api/financial-markets/getKnownTicker";
import {
  getTickerSearch,
  type TickerSearchResponse,
} from "@/lib/api/financial-markets/useTickerSearch";

/** Each picker has its own timer. Superseded calls settle with the last search in the burst. */
function createDebouncedTickerSearch(
  ask: (query: string) => Promise<TickerSearchResponse>,
) {
  let queued: {
    timer: ReturnType<typeof setTimeout>;
    resolve: (result: Promise<TickerSearchResponse>) => void;
  } | undefined;
  return (query: string) => {
    const previous = queued;
    if (previous) clearTimeout(previous.timer);
    const request = new Promise<TickerSearchResponse>((resolve) => {
      const timer = setTimeout(() => {
        queued = undefined;
        resolve(ask(query));
      }, 200);
      queued = { timer, resolve };
    });
    previous?.resolve(request);
    return request;
  };
}

export type TickerAutocompleteItem = {
  currency: string;
  exchange: string;
  /** Set on a listing the server has already, shown where tickers can't be searched. */
  financialAssetId?: number;
  isin?: string;
  name: string;
  symbol: string;
};

export type TickerAutocompleteHit = Hit<TickerAutocompleteItem>;

// The search response has no per-listing unique ID (no ISIN/MIC) — a symbol
// alone is not unique because the same ticker (e.g. "MSFT") can appear once
// per exchange it's listed on. Compose symbol + exchange for a React `key`
// that's unique per result row instead of colliding across listings.
export function getTickerAutocompleteItemKey(
  item: TickerAutocompleteItem,
): string {
  return `${item.symbol}::${item.exchange}`;
}

/** "Airbus SE · XPAR · EUR": what tells one listing of a ticker from another. */
export const describeListing = (listing: Omit<TickerAutocompleteItem, "symbol">) =>
  [listing.name, listing.exchange, listing.currency].filter(Boolean).join(" · ");

/**
 * Why nothing was found: the server has no market data at all, it doesn't know the typed ticker
 * either, or the search or the lookup failed.
 */
type TickerSearchProblem = "unavailable" | "unknown" | "failed" | "lookup-failed";

interface UseTickerAutocompleteOptions {
  /**
   * Without market data to search, a typed ticker is looked up among the assets the server has, and
   * picking one of them confirms it. Editing the text after a pick takes it back, with an empty ticker.
   */
  acceptsTypedTicker?: boolean;
  selectedTicker?: string | null;
  onTickerSelected: (ticker: string, listing?: TickerAutocompleteItem) => void;
}

/**
 * Shared Algolia-autocomplete-core wiring for both TickerAutoComplete
 * (compact, used in portfolio modals) and TickerExplorerAutoComplete (rich,
 * used in the market Explorer). Each component keeps its own item/panel
 * rendering — only the search/open/close/touch plumbing is shared here.
 */
export function useTickerAutocomplete({
  acceptsTypedTicker = false,
  selectedTicker,
  onTickerSelected,
}: UseTickerAutocompleteOptions) {
  const t = useTranslations();
  const inputRef = useRef<HTMLInputElement>(null);
  // autocomplete-core's getInputProps/getFormProps take the input element
  // while rendering, so it is mirrored into state rather than read off the ref.
  const [inputElement, setInputElement] = useState<HTMLInputElement | null>(
    null,
  );
  const attachInput = useCallback((element: HTMLInputElement | null) => {
    inputRef.current = element;
    setInputElement(element);
  }, []);
  const panelRef = useRef<HTMLDivElement>(null);
  const environmentRef = useRef<HTMLElement>(null);
  // Keep the latest selection callback in a ref so the autocomplete instance
  // (memoized on `t` only) can call it from `onSelect` without being recreated.
  const onSelectedRef = useRef(onTickerSelected);
  useEffect(() => {
    onSelectedRef.current = onTickerSelected;
  }, [onTickerSelected]);
  const [autocompleteState, setAutocompleteState] =
    useState<AutocompleteState<TickerAutocompleteHit>>();
  // Without an explicit id, autocomplete-core names its elements from a
  // module-level counter. The server's counter keeps climbing across requests
  // while the browser's starts at 0, so the input's id and aria attributes
  // never matched on hydration. React's useId is the same on both sides.
  const autocompleteId = useId();
  const pickedRef = useRef<string>(undefined);
  const search = useMemo(() => createDebouncedTickerSearch(getTickerSearch), []);
  const lookUp = useMemo(() => createDebouncedTickerSearch(getKnownTicker), []);
  const [searchProblem, setSearchProblem] = useState<TickerSearchProblem>();
  const unavailableRef = useRef(false);
  const latestQueryRef = useRef("");

  const autocomplete = useMemo(
    () =>
      createAutocomplete<
        TickerAutocompleteHit,
        React.BaseSyntheticEvent,
        React.MouseEvent,
        React.KeyboardEvent
      >({
        id: autocompleteId,
        placeholder: t("explorer-search-placeholder"),
        debug: false,
        openOnFocus: true,
        onStateChange({ state }) {
          setAutocompleteState(state);
        },
        getSources({ query }) {
          return [
            {
              sourceId: "tickers",
              getItems() {
                // `openOnFocus` triggers this with an empty query as soon as
                // the input is focused (before the user types anything). The
                // API rejects an empty/whitespace-only searchTerm with a 400,
                // so skip the request entirely in that case.
                const trimmedQuery = query.trim();
                latestQueryRef.current = trimmedQuery;
                // An answer to text that was changed since says nothing about the new text.
                const report = (problem: TickerSearchProblem | undefined) => {
                  if (latestQueryRef.current === trimmedQuery) setSearchProblem(problem);
                };
                const findKnown = () =>
                  // The newest text: the searches it replaced are answered after its own.
                  lookUp(latestQueryRef.current).then(
                    (results) => {
                      report(results.length > 0 ? "unavailable" : "unknown");
                      return results as TickerAutocompleteHit[];
                    },
                    () => {
                      report("lookup-failed");
                      return [];
                    },
                  );
                // Without market data every further search would be refused as well.
                if (unavailableRef.current) {
                  if (!trimmedQuery || !acceptsTypedTicker) {
                    setSearchProblem("unavailable");
                    return Promise.resolve([]);
                  }
                  return findKnown();
                }
                if (!trimmedQuery) return Promise.resolve([]);
                return search(trimmedQuery).then(
                  (results) => {
                    report(undefined);
                    return results as TickerAutocompleteHit[];
                  },
                  (error: unknown) => {
                    unavailableRef.current =
                      getApiErrorCode(error) ===
                      API_ERROR_CODE.FEATURE_DISABLED;
                    if (unavailableRef.current && acceptsTypedTicker) {
                      return findKnown();
                    }
                    report(unavailableRef.current ? "unavailable" : "failed");
                    return [];
                  },
                );
              },
              // Selecting an option with the keyboard (ArrowDown + Enter) goes
              // through the source's onSelect. Without it, only mouse clicks
              // select a ticker and Enter silently does nothing.
              onSelect({ item, setQuery, setIsOpen }) {
                pickedRef.current = item.symbol;
                setQuery(item.symbol);
                setIsOpen(false);
                onSelectedRef.current(item.symbol, item);
              },
            },
          ] as AutocompleteSource<TickerAutocompleteHit>[];
        },
      }),
    [acceptsTypedTicker, autocompleteId, lookUp, search, t],
  );

  const onItemClick = (ticker: string, listing?: TickerAutocompleteItem) => {
    pickedRef.current = ticker;
    autocomplete.setQuery(ticker);
    autocomplete.setIsOpen(false);
    onTickerSelected(ticker, listing);
  };

  useEffect(() => {
    const handlePointerDown = (event: PointerEvent) => {
      if (panelRef.current?.contains(event.target as Node)) return;
      autocomplete.setIsOpen(false);
    };

    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [autocomplete]);

  const query = autocompleteState?.query.trim();
  useEffect(() => {
    if (!acceptsTypedTicker || pickedRef.current === undefined) return;
    if (query === pickedRef.current) return;
    pickedRef.current = undefined;
    onSelectedRef.current("");
  }, [acceptsTypedTicker, query]);

  const { getEnvironmentProps } = autocomplete;
  useEffect(() => {
    if (!environmentRef.current || !panelRef.current || !inputRef.current) {
      return undefined;
    }

    const { onTouchStart, onTouchMove } = getEnvironmentProps({
      formElement: environmentRef.current,
      inputElement: inputRef.current,
      panelElement: panelRef.current,
    });

    window.addEventListener("touchstart", onTouchStart);
    window.addEventListener("touchmove", onTouchMove);

    return () => {
      window.removeEventListener("touchstart", onTouchStart);
      window.removeEventListener("touchmove", onTouchMove);
    };
  }, [getEnvironmentProps]);

  useEffect(() => {
    if (selectedTicker) autocomplete.setQuery(selectedTicker);
  }, [autocomplete, selectedTicker]);

  return {
    autocomplete,
    autocompleteState,
    inputElement,
    attachInput,
    panelRef,
    environmentRef,
    onItemClick,
    searchProblem,
  };
}
