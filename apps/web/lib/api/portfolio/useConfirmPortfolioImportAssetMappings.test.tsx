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

test("saves the tickers a server without market data knows and returns the others", async () => {
  const saved: number[] = [];
  const patch = vi.spyOn(api, "patch").mockImplementation(async (_url, body) => {
    const batch = (body as { decisions: { groupId: number; symbol?: string }[] })
      .decisions;
    // One unknown ticker refuses the whole request.
    if (batch.some(({ symbol }) => symbol === "NOPE")) {
      throw { response: { data: { code: "feature_disabled" }, status: 501 } };
    }
    saved.push(...batch.map(({ groupId }) => groupId));
    return { data: {} };
  });
  const client = new QueryClient();
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(useConfirmPortfolioImportAssetMappings, {
    wrapper,
  });

  let unknown: unknown;
  await act(async () => {
    unknown = await result.current.mutateAsync({
      importSessionId: 12,
      decisions: [
        { action: "use_external_symbol", groupId: 1, symbol: "AMD" },
        { action: "use_external_symbol", groupId: 2, symbol: "NOPE" },
        { action: "skip_group", groupId: 3 },
      ],
    });
  });

  expect(unknown).toEqual([{ groupId: 2, symbol: "NOPE" }]);
  expect(saved).toEqual([3, 1]);
  expect(patch).toHaveBeenCalledTimes(4);
});

test("fails when a server without market data refuses a suggested listing", async () => {
  const refusal = { response: { data: { code: "feature_disabled" }, status: 501 } };
  const patch = vi.spyOn(api, "patch").mockRejectedValue(refusal);
  const client = new QueryClient();
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(useConfirmPortfolioImportAssetMappings, {
    wrapper,
  });

  await act(async () => {
    await expect(
      result.current.mutateAsync({
        importSessionId: 12,
        decisions: [{ action: "use_candidate", candidateId: 4, groupId: 1 }],
      }),
    ).rejects.toBe(refusal);
  });
  expect(patch).toHaveBeenCalledTimes(1);
});
