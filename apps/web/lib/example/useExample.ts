import { QueryCache, QueryClient, useQuery } from "@tanstack/react-query";
import { type AxiosInstance, isAxiosError } from "axios";

import { getTransactions } from "@/lib/api/account/useTransactions";
import { getBudgetsFull } from "@/lib/api/budget/useBudgetsFull";
import { getNetWorth } from "@/lib/api/net-worth/useNetWorth";
import { getAggregateDashboard } from "@/lib/api/portfolio/usePortfolioDashboard";
import { getPortfoliosHoldings } from "@/lib/api/portfolio/usePortfoliosHoldings";
import { getNetWorthHistory } from "@/lib/api/reports/netWorthHistory";
import {
  getQueryRetryDelayMs,
  shouldRetryQuery,
} from "@/lib/query/retry-policy";
import { viewerTimeZoneParams } from "@/lib/reports/viewer-timezone";

import { exampleApi } from "./example-api";

/** Every query of the example household starts with this, in a cache of its own. */
export const EXAMPLE_KEY = "example";

/** The API's answers for "there is no example for you": signed out, refused, or gone. */
const CLOSED = new Set([401, 403, 404]);

/**
 * The example's own query cache, made for one visit and dropped with it. The app's cache holds the
 * person's household under the same names ("net-worth"), so the two never share one.
 * `onClosed` is called when the API no longer lets the person look, which is once their household
 * has an account.
 */
export function createExampleQueryClient(onClosed: () => void): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        refetchOnWindowFocus: false,
        retry: (count, error) =>
          !CLOSED.has(statusOf(error) ?? 0) && shouldRetryQuery(count, error),
        retryDelay: getQueryRetryDelayMs,
        staleTime: Infinity,
      },
    },
    queryCache: new QueryCache({
      onError: (error) => {
        if (CLOSED.has(statusOf(error) ?? 0)) onClosed();
      },
    }),
  });
}

function statusOf(error: unknown): number | undefined {
  return isAxiosError(error) ? error.response?.status : undefined;
}

function useExampleQuery<T>(
  key: readonly unknown[],
  read: (client: AxiosInstance) => Promise<T>,
) {
  return useQuery({
    queryKey: [EXAMPLE_KEY, ...key],
    queryFn: () => read(exampleApi),
  });
}

export const useExampleHousehold = () =>
  useExampleQuery(["household"], async (client) => {
    // The client puts it under `/v1/example/`, whose root names the household.
    const { data } = await client.get<{ household: { name: string } }>("/v1/");
    return data.household;
  });

export const useExampleNetWorth = () =>
  useExampleQuery(["net-worth"], (client) => getNetWorth(client));

export const useExampleNetWorthHistory = () =>
  useExampleQuery(["net-worth-history"], (client) =>
    getNetWorthHistory(viewerTimeZoneParams(), client),
  );

export const EXAMPLE_TRANSACTION_DAYS = 30;

export const useExampleTransactions = () =>
  useExampleQuery(["transactions"], (client) => {
    const toDate = new Date();
    const fromDate = new Date(
      toDate.getFullYear(),
      toDate.getMonth(),
      toDate.getDate() - EXAMPLE_TRANSACTION_DAYS + 1,
    );
    return getTransactions({ fromDate, toDate }, client);
  });

export const useExampleBudgets = () =>
  useExampleQuery(["budgets"], (client) => getBudgetsFull(client));

export const useExamplePortfolio = () =>
  useExampleQuery(["portfolio"], (client) =>
    getAggregateDashboard("YTD", client),
  );

export const useExampleHoldings = () =>
  useExampleQuery(["holdings"], (client) => getPortfoliosHoldings(client));
