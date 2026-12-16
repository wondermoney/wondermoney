// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";

import useWatchlist from "./useWatchlist";

const api = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }));
vi.mock("../api", () => ({ default: api }));

const legacyKey = "wondermoney.financialMarketsWatchlist.v1";

afterEach(() => {
  cleanup();
  window.localStorage.removeItem(legacyKey);
});

it("retains the unsynced symbols if the legacy watchlist is only partly imported", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const invalidate = vi.spyOn(client, "invalidateQueries");
  window.localStorage.setItem(legacyKey, JSON.stringify({ state: { symbols: ["ACME", "TEST"] }, version: 0 }));
  api.get.mockResolvedValue({ data: { symbols: [] } });
  api.put.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error("Offline"));
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;

  const first = renderHook(() => useWatchlist(), { wrapper });
  await waitFor(() => expect(invalidate).toHaveBeenCalledOnce());
  expect(api.put.mock.calls).toEqual([
    ["/v1/financial-markets/watchlist/ACME"],
    ["/v1/financial-markets/watchlist/TEST"],
  ]);
  expect(JSON.parse(window.localStorage.getItem(legacyKey) ?? "null")).toEqual({
    state: { symbols: ["TEST"] },
    version: 0,
  });

  first.unmount();
  api.put.mockResolvedValueOnce({});
  renderHook(() => useWatchlist(), { wrapper });
  await waitFor(() => expect(window.localStorage.getItem(legacyKey)).toBeNull());
  expect(api.put).toHaveBeenLastCalledWith("/v1/financial-markets/watchlist/TEST");
  expect(api.put).toHaveBeenCalledTimes(3);
});
