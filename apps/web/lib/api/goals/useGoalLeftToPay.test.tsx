// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import { goalsQueryKey } from "./keys";
import useGoalLeftToPay from "./useGoalLeftToPay";

const api = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("../api", () => ({ default: api }));

afterEach(() => {
  cleanup();
  api.get.mockReset();
});

test("asks what is left of this transaction, and again after any change to goals", async () => {
  api.get.mockResolvedValueOnce({
    data: { amounts: [{ currency: "EUR", max: 32.5 }] },
  });
  api.get.mockResolvedValue({
    data: { amounts: [{ currency: "EUR", max: 42.5 }] },
  });
  const client = new QueryClient();
  const { result } = renderHook(() => useGoalLeftToPay(3, { enabled: true }), {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  await waitFor(() =>
    expect(result.current.data).toEqual([{ currency: "EUR", max: 32.5 }]),
  );
  expect(api.get).toHaveBeenCalledWith("/v1/goals/left-to-pay", {
    params: { transactionKey: 3 },
  });

  await client.invalidateQueries({ queryKey: goalsQueryKey });
  await waitFor(() =>
    expect(result.current.data).toEqual([{ currency: "EUR", max: 42.5 }]),
  );
});
