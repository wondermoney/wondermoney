// @vitest-environment jsdom
import { focusManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, expect, test, vi } from "vitest";

import api from "../api";
import useConfigs from "./useConfigs";

vi.mock("../api", () => ({ default: { get: vi.fn() } }));

const TWO_DAYS_IN_MS = 2 * 24 * 60 * 60 * 1000;

afterEach(() => {
  vi.useRealTimers();
  focusManager.setFocused(undefined);
});

test("a tab left open in the background asks the server for nothing", async () => {
  vi.useFakeTimers();
  vi.mocked(api.get).mockResolvedValue({ data: { currencies: [] } });
  const client = new QueryClient();
  const { unmount } = renderHook(() => useConfigs(), {
    wrapper: ({ children }) => (
      <NextIntlClientProvider locale="en" messages={{}}>
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      </NextIntlClientProvider>
    ),
  });
  await vi.advanceTimersByTimeAsync(0);
  expect(api.get).toHaveBeenCalledTimes(1);

  // The server counts a request as the person using WonderMoney that day.
  focusManager.setFocused(false);
  await vi.advanceTimersByTimeAsync(TWO_DAYS_IN_MS);
  expect(api.get).toHaveBeenCalledTimes(1);

  focusManager.setFocused(true);
  await vi.advanceTimersByTimeAsync(0);
  expect(api.get).toHaveBeenCalledTimes(2);
  unmount();
  client.clear();
});
