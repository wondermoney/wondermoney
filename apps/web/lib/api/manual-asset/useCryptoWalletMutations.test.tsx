// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test } from "vitest";

import api from "../api";
import type { CryptoWalletDto } from "./types";
import { useUpdateWalletAddressLabel } from "./useCryptoWalletMutations";
import useManualAsset from "./useManualAsset";

const originalAdapter = api.defaults.adapter;

afterEach(() => {
  cleanup();
  api.defaults.adapter = originalAdapter;
});

test("a wallet change shows on the asset's page before the asset is read again", async () => {
  const before = { wallet: "before" } as unknown as CryptoWalletDto;
  const after = { wallet: "after" } as unknown as CryptoWalletDto;
  let reads = 0;
  api.defaults.adapter = async (config) => {
    const isRead = config.method === "get";
    // The read after the change never answers.
    if (isRead && ++reads > 1) return new Promise(() => {});
    return {
      config,
      data: isRead ? { asset: {}, wallet: before } : { wallet: after },
      headers: {},
      status: 200,
      statusText: "OK",
    };
  };
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(
    () => ({
      page: useManualAsset(21),
      rename: useUpdateWalletAddressLabel(),
    }),
    { wrapper },
  );
  await waitFor(() => expect(result.current.page.data?.wallet).toEqual(before));

  await act(async () => {
    await result.current.rename.mutateAsync({
      manualAssetId: 21,
      addressId: 31,
      label: "Savings",
    });
  });

  await waitFor(() => expect(result.current.page.data?.wallet).toEqual(after));
});
