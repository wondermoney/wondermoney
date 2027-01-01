// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { resolveViewerTimeZone } from "@/lib/reports/viewer-timezone";

import {
  useLoanAdjustmentMutations,
  useLoanRateMutations,
} from "./useLoanHistory";

const apiMock = vi.hoisted(() => ({
  post: vi.fn(),
  patch: vi.fn(),
  delete: vi.fn(),
}));
vi.mock("../api", () => ({ default: apiMock }));

function Buttons() {
  const adjustments = useLoanAdjustmentMutations(5);
  const rates = useLoanRateMutations(5);
  return (
    <>
      <button
        onClick={() =>
          void adjustments.create
            .mutateAsync({
              type: "FEE",
              effectiveDate: "2026-01-01",
              amount: 2,
            })
            .catch(() => undefined)
        }
      >
        Add adjustment
      </button>
      <button
        onClick={() =>
          void rates.update.mutateAsync({
            key: 9,
            body: { annualInterestRateBps: 450 },
          })
        }
      >
        Edit rate
      </button>
    </>
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function setup() {
  const client = new QueryClient();
  const invalidated: unknown[] = [];
  const original = client.invalidateQueries.bind(client);
  client.invalidateQueries = ((filters?: Parameters<typeof original>[0]) => {
    invalidated.push(filters?.queryKey);
    return original(filters);
  }) as typeof client.invalidateQueries;
  render(
    <QueryClientProvider client={client}>
      <Buttons />
    </QueryClientProvider>,
  );
  return invalidated;
}

it("sends adjustments and rate changes to the loan's routes", async () => {
  apiMock.post.mockResolvedValue({});
  apiMock.patch.mockResolvedValue({});
  setup();
  fireEvent.click(screen.getByRole("button", { name: "Add adjustment" }));
  fireEvent.click(screen.getByRole("button", { name: "Edit rate" }));

  await waitFor(() =>
    expect(apiMock.post).toHaveBeenCalledWith(
      "/v1/loan/5/adjustments",
      { type: "FEE", effectiveDate: "2026-01-01", amount: 2 },
      expect.objectContaining({
        params: { timezone: resolveViewerTimeZone() },
      }),
    ),
  );
  await waitFor(() =>
    expect(apiMock.patch).toHaveBeenCalledWith(
      "/v1/loan/5/rate-periods/9",
      { annualInterestRateBps: 450 },
      { params: { timezone: resolveViewerTimeZone() } },
    ),
  );
});

it("refreshes the loan (with its schedule, projection and lists), the loan totals, net worth (today and over time) and the assets loans secure", async () => {
  apiMock.post.mockResolvedValue({});
  const invalidated = setup();
  fireEvent.click(screen.getByRole("button", { name: "Add adjustment" }));

  await waitFor(() => expect(invalidated).toHaveLength(6));
  expect(invalidated).toEqual([
    ["loans"],
    ["loan", 5],
    ["net-worth"],
    ["reports", "net-worth-history"],
    ["manual-assets"],
    ["manual-asset"],
  ]);
});

it.each([
  ["loan_closed", [["loan", 5]]],
  ["conflict", []],
])(
  "reads the loan again when a change is refused because it is closed: %s",
  async (code, expected) => {
    apiMock.post.mockRejectedValue({
      response: { data: { code }, status: 409 },
    });
    const invalidated = setup();
    fireEvent.click(screen.getByRole("button", { name: "Add adjustment" }));

    await waitFor(() => expect(apiMock.post).toHaveBeenCalled());
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    expect(invalidated).toEqual(expected);
  },
);
