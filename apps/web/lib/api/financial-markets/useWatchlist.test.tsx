// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";

import useWatchlist, { useToggleWatchlist } from "./useWatchlist";

const api = vi.hoisted(() => ({ delete: vi.fn(), get: vi.fn(), put: vi.fn() }));
vi.mock("../api", () => ({ default: api }));

const legacyKey = "wondermoney.financialMarketsWatchlist.v1";

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  window.localStorage.removeItem(legacyKey);
});

it("rolls back only the failed ticker while another removal is still pending", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  api.get.mockResolvedValue({ data: { symbols: ["ACME", "TEST"] } });
  let rejectRemoval!: (reason: Error) => void;
  const refused = new Promise<never>((_resolve, reject) => {
    rejectRemoval = reject;
  });
  let approveRemoval!: () => void;
  const accepted = new Promise<void>((resolve) => {
    approveRemoval = resolve;
  });
  api.delete.mockImplementation((path: string) => path.endsWith("/ACME") ? refused : accepted);
  const { result } = renderHook(() => ({
    list: useWatchlist(),
    first: useToggleWatchlist(),
    second: useToggleWatchlist(),
  }), { wrapper });
  await waitFor(() => expect(result.current.list.data).toEqual(["ACME", "TEST"]));

  act(() => {
    result.current.first.mutate({ isWatched: true, symbol: "ACME" });
    result.current.second.mutate({ isWatched: true, symbol: "TEST" });
  });
  await waitFor(() => expect(result.current.list.data).toEqual([]));
  rejectRemoval(new Error("Offline"));
  await waitFor(() => expect(result.current.first.isError).toBe(true));
  expect(result.current.list.data).toEqual(["ACME"]);

  api.get.mockResolvedValue({ data: { symbols: ["ACME"] } });
  approveRemoval();
  await waitFor(() => expect(result.current.second.isSuccess).toBe(true));
  expect(result.current.list.data).toEqual(["ACME"]);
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
