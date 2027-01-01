// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { expect, test, vi } from "vitest";

import api from "../api";
import useAccountShares, { accountSharesQueryKey } from "./useAccountShares";

vi.mock("../api", () => ({ default: { get: vi.fn() } }));

test("the sharing kept from an earlier visit is read again on opening", async () => {
  const stored = { accountKey: 7, canManage: true, members: [] };
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: 60_000 } },
  });
  client.setQueryData(accountSharesQueryKey(7), { ...stored, isPrivate: false });
  vi.mocked(api.get).mockResolvedValue({ data: { ...stored, isPrivate: true } });
  const { result } = renderHook(() => useAccountShares(7), {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  expect(result.current.data?.isPrivate).toBe(false);
  expect(result.current.isFetchedAfterMount).toBe(false);
  await waitFor(() => expect(result.current.data?.isPrivate).toBe(true));
  expect(result.current.isFetchedAfterMount).toBe(true);
});
