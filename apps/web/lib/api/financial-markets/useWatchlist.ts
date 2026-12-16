import {
  type QueryClient,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useEffect } from "react";

import api from "../api";

interface WatchlistResponse {
  symbols: string[];
}

interface LegacyWatchlist {
  state?: { symbols?: unknown };
  version?: number;
}

const WATCHLIST_QUERY_KEY = ["financial-markets", "watchlist"] as const;

// The pre-server watchlist lived only in this localStorage key (Zustand persist).
const LEGACY_WATCHLIST_STORAGE_KEY = "wondermoney.financialMarketsWatchlist.v1";

async function getWatchlist(): Promise<string[]> {
  const { data } = await api.get<WatchlistResponse>(
    "/v1/financial-markets/watchlist",
  );
  return data.symbols;
}

export default function useWatchlist() {
  useMigrateLocalWatchlist();
  return useQuery({ queryFn: getWatchlist, queryKey: WATCHLIST_QUERY_KEY });
}

export function useToggleWatchlist() {
  const queryClient = useQueryClient();

  return useMutation<
    unknown,
    Error,
    { isWatched: boolean; symbol: string },
    { previous: string[] }
  >({
    mutationFn: ({ isWatched, symbol }) =>
      isWatched
        ? api.delete(
            `/v1/financial-markets/watchlist/${encodeURIComponent(symbol)}`,
          )
        : api.put(
            `/v1/financial-markets/watchlist/${encodeURIComponent(symbol)}`,
          ),
    // Optimistically flip membership so the star toggles instantly, then roll
    // back on error and reconcile with the server on settle.
    onError: (_error, _variables, context) => {
      if (context?.previous) {
        queryClient.setQueryData(WATCHLIST_QUERY_KEY, context.previous);
      }
    },
    onMutate: async ({ isWatched, symbol }) => {
      await queryClient.cancelQueries({ queryKey: WATCHLIST_QUERY_KEY });
      const previous =
        queryClient.getQueryData<string[]>(WATCHLIST_QUERY_KEY) ?? [];
      const next = isWatched
        ? previous.filter((existing) => existing !== symbol)
        : [...previous, symbol];
      queryClient.setQueryData(WATCHLIST_QUERY_KEY, next);
      return { previous };
    },
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: WATCHLIST_QUERY_KEY }),
  });
}

let localWatchlistMigrationInFlight = false;

// One-time import of the pre-server (localStorage-only) watchlist so existing
// users don't lose the symbols they had before the server-backed store.
function useMigrateLocalWatchlist() {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (localWatchlistMigrationInFlight || typeof window === "undefined") return;
    localWatchlistMigrationInFlight = true;
    void migrateLocalWatchlist(queryClient)
      .catch(() => undefined)
      .finally(() => { localWatchlistMigrationInFlight = false; });
  }, [queryClient]);
}

async function migrateLocalWatchlist(queryClient: QueryClient): Promise<void> {
  const raw = window.localStorage.getItem(LEGACY_WATCHLIST_STORAGE_KEY);
  if (!raw) return;

  let saved: LegacyWatchlist | null = null;
  try {
    saved = JSON.parse(raw) as LegacyWatchlist | null;
  } catch {
    // Discard an unreadable legacy value.
  }
  const found = saved?.state?.symbols;
  const symbols = Array.isArray(found)
    ? [...new Set(found.filter((symbol): symbol is string => typeof symbol === "string"))]
    : [];

  const results = await Promise.allSettled(
    symbols.map((symbol) =>
      api.put(`/v1/financial-markets/watchlist/${encodeURIComponent(symbol)}`),
    ),
  );
  const remaining = symbols.filter((_, index) => results[index]?.status === "rejected");
  if (window.localStorage.getItem(LEGACY_WATCHLIST_STORAGE_KEY) === raw) {
    if (remaining.length) {
      window.localStorage.setItem(LEGACY_WATCHLIST_STORAGE_KEY, JSON.stringify({
        ...saved,
        state: { ...saved?.state, symbols: remaining },
      }));
    } else {
      window.localStorage.removeItem(LEGACY_WATCHLIST_STORAGE_KEY);
    }
  }
  if (remaining.length < symbols.length) {
    await queryClient.invalidateQueries({ queryKey: WATCHLIST_QUERY_KEY });
  }
}
