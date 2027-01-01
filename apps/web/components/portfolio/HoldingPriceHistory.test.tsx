// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test, vi } from "vitest";

import type { HoldingPriceHistory as History } from "@/lib/api/portfolio/useHoldingPriceOverrides";
import type { PortfolioHolding } from "@/lib/api/portfolio/usePortfoliosHoldings";

import messages from "../../messages/en/common.json";
import portugueseMessages from "../../messages/pt/common.json";

const state = vi.hoisted(() => ({
  history: {
    currency: "USD",
    prices: [
      { date: "2026-01-02", price: 12, provider: null, source: "manual" },
      { date: "2026-01-03", price: 13, provider: "stooq", source: "market" },
    ],
  } as History,
  dayFailed: false,
  dayPending: false,
  historyFailed: false,
  refetchHistory: vi.fn(),
  refetchDay: vi.fn(),
  remove: vi.fn(),
  save: vi.fn(),
}));
const household = vi.hoisted(() => ({
  access: "writer" as "writer" | "viewer" | "loading",
}));
vi.mock("@/lib/household/useHouseholdWriteAccess", () => ({
  useHouseholdWriteAccess: () => ({
    viewer: household.access === "viewer",
    canWrite: household.access === "writer",
    checking: household.access === "loading",
  }),
}));
afterEach(() => {
  household.access = "writer";
});

vi.mock("@/lib/api/portfolio/useHoldingPriceOverrides", () => ({
  useDeleteHoldingPriceOverride: () => ({ isPending: false, mutateAsync: state.remove }),
  useHoldingPriceHistory: () => ({
    data: state.historyFailed ? undefined : state.history,
    isError: state.historyFailed,
    isLoading: false,
    refetch: state.refetchHistory,
  }),
  useHoldingPriceOnDay: (_asset: number, date: string) => ({
    isError: state.dayFailed,
    isPending: state.dayPending,
    refetch: state.refetchDay,
    data: state.dayFailed || state.dayPending ? undefined : date === "2026-01-02"
      ? { currency: "USD", date, override: { note: "manual note", price: 12 }, price: 12, provider: null, source: "manual" }
      : { currency: "USD", date, override: null, price: 13, provider: null, source: date > "2026-01-02" ? "manual" : "market" },
  }),
  useSaveHoldingPriceOverride: () => ({ isPending: false, mutateAsync: state.save }),
}));
vi.mock("@/components/ui/charts", () => ({
  AreaLineChartBase: ({ data }: { data: { manual: number | null }[] }) => (
    <div data-testid="price-chart" data-points={data.length} data-manual={data.filter((row) => row.manual !== null).length} />
  ),
  useChartFormatters: () => ({ formatCompactCurrency: (value: number) => String(value) }),
}));
vi.mock("@/components/ui/dialog-responsive", () => ({
  DrawerDialog: ({ open, title, children }: { open: boolean; title: string; children: React.ReactNode }) => (open ? <div role="dialog" aria-label={title}>{children}</div> : null),
}));

import { HoldingPriceHistory } from "./HoldingPriceHistory";

// The holding's own figures are in the viewer's EUR; the security is priced in USD.
const holding = { allocation: 1, averageBuyPrice: 10, currency: "EUR", currentPrice: 12, currentValue: 12, financialAssetKey: 7, financialAssetName: "Test asset", financialAssetSymbol: "TEST", financialAssetType: "Stock", quantity: 1, unrealizedGains: 2, unrealizedGainsPercentage: 20 } satisfies PortfolioHolding;

function mount() {
  return render(<NextIntlClientProvider locale="en" messages={messages} timeZone="UTC"><HoldingPriceHistory holding={holding} enabled /></NextIntlClientProvider>);
}

afterEach(() => {
  cleanup();
  state.save.mockReset();
  state.remove.mockReset();
  state.dayFailed = false;
  state.dayPending = false;
  state.historyFailed = false;
  state.refetchHistory.mockReset();
  state.refetchDay.mockClear();
});

test("charts every price and marks only the manual days", () => {
  mount();
  const chart = screen.getByTestId("price-chart");
  assert.equal(chart.dataset["points"], "2");
  assert.equal(chart.dataset["manual"], "1");
  assert.equal(screen.getAllByRole("button", { name: "Edit" }).length, 1);
});

test("says which provider the market prices came from", () => {
  mount();
  assert.ok(screen.getByText("Market prices from Stooq."));
});

test("offers to retry the price history when its initial read fails", () => {
  state.historyFailed = true;
  mount();
  fireEvent.click(screen.getByRole("button", { name: messages["try-again"] }));
  assert.equal(state.refetchHistory.mock.calls.length, 1);
});

test("saves a dated price in the security's currency, not the viewer's", async () => {
  state.save.mockResolvedValue({});
  mount();
  fireEvent.click(screen.getByRole("button", { name: "Set price" }));
  fireEvent.change(screen.getByLabelText("Date"), { target: { value: "2026-02-01" } });
  fireEvent.change(screen.getByLabelText("Price (USD)"), { target: { value: "25.50" } });
  fireEvent.change(screen.getByLabelText("Note (optional)"), { target: { value: "Closing price" } });
  fireEvent.click(screen.getByRole("button", { name: "Save price" }));
  await waitFor(() => assert.equal(state.save.mock.calls.length, 1));
  assert.deepEqual(state.save.mock.calls[0]?.[0], { currency: "USD", date: "2026-02-01", financialAssetKey: 7, note: "Closing price", price: 25.5 });
});

test("says when a day inherits an earlier manual price", () => {
  mount();
  fireEvent.click(screen.getByRole("button", { name: "Set price" }));
  fireEvent.change(screen.getByLabelText("Date"), { target: { value: "2026-01-03" } });
  assert.ok(screen.getByText(messages["holding-price-inherited-manual"]));
});

test("edits a manual price, keeping its saved note", async () => {
  state.save.mockResolvedValue({});
  mount();
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  assert.equal((screen.getByLabelText("Note (optional)") as HTMLInputElement).value, "manual note");
  assert.equal((screen.getByLabelText("Price (USD)") as HTMLInputElement).value, "12");
  fireEvent.change(screen.getByLabelText("Price (USD)"), { target: { value: "14.75" } });
  fireEvent.click(screen.getByRole("button", { name: "Save price" }));
  await waitFor(() => assert.equal(state.save.mock.calls.length, 1));
  assert.deepEqual(state.save.mock.calls[0]?.[0], { currency: "USD", date: "2026-01-02", financialAssetKey: 7, note: "manual note", price: 14.75 });
});

test("clears the previous day's price when changing to a date without an override", () => {
  mount();
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  fireEvent.change(screen.getByLabelText("Date"), { target: { value: "2026-01-03" } });

  assert.equal((screen.getByLabelText("Price (USD)") as HTMLInputElement).value, "");
  assert.equal((screen.getByRole("button", { name: "Save price" }) as HTMLButtonElement).disabled, true);
  assert.equal(state.save.mock.calls.length, 0);
});

test("removes a manual price only after confirming", async () => {
  state.remove.mockResolvedValue(undefined);
  mount();
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  fireEvent.click(screen.getByRole("button", { name: "Remove manual price" }));
  assert.equal(state.remove.mock.calls.length, 0);
  fireEvent.click(await screen.findByRole("button", { name: "Remove" }));
  await waitFor(() => assert.equal(state.remove.mock.calls.length, 1));
  assert.deepEqual(state.remove.mock.calls[0]?.[0], { date: "2026-01-02", financialAssetKey: 7 });
});

test("keeps the form open with the server error; demo read-only blocks another submission", async () => {
  state.save.mockRejectedValue({ response: { data: { code: "demo_read_only", message: "Read only" }, status: 403 } });
  mount();
  fireEvent.click(screen.getByRole("button", { name: "Set price" }));
  fireEvent.change(screen.getByLabelText("Price (USD)"), { target: { value: "21" } });
  fireEvent.click(screen.getByRole("button", { name: "Save price" }));
  assert.equal((await screen.findByRole("alert")).textContent, "Read only");
  assert.ok(screen.getByText(messages["holding-price-demo-readonly"]));
  assert.equal((screen.getByRole("button", { name: "Save price" }) as HTMLButtonElement).disabled, true);
});

test("offers no price form for a security without a currency", () => {
  state.history = { ...state.history, currency: null };
  try {
    mount();
    assert.equal(screen.queryByRole("button", { name: "Set price" }), null);
    assert.ok(screen.getByText(messages["holding-price-no-currency"]));
  } finally {
    state.history = { ...state.history, currency: "USD" };
  }
});

test("waits for the saved note before writing over a manual holding price", () => {
  state.dayPending = true;
  mount();
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  fireEvent.change(screen.getByLabelText("Price (USD)"), { target: { value: "14.75" } });
  const button = screen.getByRole<HTMLButtonElement>("button", { name: "Save price" });

  assert.equal(button.disabled, true);
  fireEvent.click(button);
  assert.equal(state.save.mock.calls.length, 0);
});

test("can retry the price lookup without losing the price draft", () => {
  state.dayFailed = true;
  mount();
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  const price = screen.getByLabelText<HTMLInputElement>("Price (USD)");
  fireEvent.change(price, { target: { value: "14.75" } });
  fireEvent.click(screen.getByRole("button", { name: messages["try-again"] }));

  assert.equal(state.refetchDay.mock.calls.length, 1);
  assert.equal(price.value, "14.75");
});

test("saves a decimal-comma price in a Portuguese session", async () => {
  state.save.mockResolvedValue({});
  render(<NextIntlClientProvider locale="pt" messages={portugueseMessages} timeZone="UTC"><HoldingPriceHistory holding={holding} enabled /></NextIntlClientProvider>);
  fireEvent.click(screen.getByRole("button", { name: "Editar" }));
  fireEvent.change(screen.getByLabelText("Preço (USD)"), { target: { value: "12,3456" } });
  fireEvent.click(screen.getByRole("button", { name: "Guardar preço" }));

  await waitFor(() => assert.equal(state.save.mock.calls.length, 1));
  assert.equal(state.save.mock.calls[0]?.[0].price, 12.3456);
});

test("discards the previous asset's draft when the holding changes", () => {
  const view = mount();
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  fireEvent.change(screen.getByLabelText("Price (USD)"), { target: { value: "81.25" } });
  view.rerender(<NextIntlClientProvider locale="en" messages={messages} timeZone="UTC"><HoldingPriceHistory holding={{ ...holding, financialAssetKey: 8 }} enabled /></NextIntlClientProvider>);

  assert.ok(!screen.queryByRole("dialog"), "the previous holding's dialog should be closed");
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  assert.equal(screen.getByLabelText<HTMLInputElement>("Price (USD)").value, "12");
});

test("reads out a low manual price", () => {
  const { prices } = state.history;
  state.history.prices = [{ date: "2026-01-02", price: 0.000012, provider: null, source: "manual" }];
  try {
    const { container } = mount();
    assert.match(container.textContent ?? "", /\$0\.000012/);
  } finally {
    state.history.prices = prices;
  }
});

test.each(["viewer", "loading"] as const)("shows the prices and sets none while the reader is: %s", (access) => {
  household.access = access;
  mount();
  assert.ok(screen.getByTestId("price-chart"));
  for (const name of ["Set price", "Edit"])
    assert.equal(screen.queryByRole("button", { name }), null);
});
