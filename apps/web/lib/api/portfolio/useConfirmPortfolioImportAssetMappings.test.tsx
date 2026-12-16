// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook } from "@testing-library/react";
import type { PropsWithChildren } from "react";
import { afterEach, expect, test, vi } from "vitest";

import api from "../api";
import useConfirmPortfolioImportAssetMappings from "./useConfirmPortfolioImportAssetMappings";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const decisions = Array.from({ length: 205 }, (_, index) => ({
  action: "skip_group" as const,
  groupId: index + 1,
}));

test("saves all asset mappings in order within the server's request limit", async () => {
  const patch = vi.spyOn(api, "patch").mockResolvedValue({ data: {} });
  const client = new QueryClient();
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(useConfirmPortfolioImportAssetMappings, {
    wrapper,
  });
  await act(async () => {
    await result.current.mutateAsync({ importSessionId: 12, decisions });
  });

  expect(patch.mock.calls.map(([, body]) => body)).toEqual([
    { decisions: decisions.slice(0, 100) },
    { decisions: decisions.slice(100, 200) },
    { decisions: decisions.slice(200) },
  ]);
});

test("leaves later mappings untouched if the server refuses a batch", async () => {
  const patch = vi
    .spyOn(api, "patch")
    .mockResolvedValueOnce({ data: {} })
    .mockRejectedValueOnce(new Error("second batch refused"));
  const client = new QueryClient();
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(useConfirmPortfolioImportAssetMappings, {
    wrapper,
  });

  await act(async () => {
    await expect(
      result.current.mutateAsync({ importSessionId: 12, decisions }),
    ).rejects.toThrow("second batch refused");
  });

  expect(patch.mock.calls.map(([, body]) => body)).toEqual([
    { decisions: decisions.slice(0, 100) },
    { decisions: decisions.slice(100, 200) },
  ]);
});
