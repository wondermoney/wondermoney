// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeAll, test, vi } from "vitest";

import type { ManualAssetValuation } from "@/lib/api/manual-asset/types";
import { dayString } from "@/lib/manual-assets/asset-view";

import enAssets from "../../messages/en/assets.json";
import enCommon from "../../messages/en/common.json";
import enNavigation from "../../messages/en/navigation.json";
import ValuationDrawer from "./ValuationDrawer";

const state = vi.hoisted(() => ({
  save: vi.fn(),
  onOpenChange: vi.fn(),
}));

vi.mock("@/lib/api/manual-asset/useManualAssetMutations", () => ({
  useSaveValuation: () => ({ mutateAsync: state.save, isPending: false }),
}));

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
  window.matchMedia ??= ((query: string) => ({
    matches: true,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  state.save.mockReset();
  state.onOpenChange.mockReset();
});

test("opens a new valuation on the current day when the detail page was left open overnight", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 6, 11, 23, 55));
  state.save.mockResolvedValue({});
  const asset = { currency: "EUR", manualAssetKey: 5, value: 250_000 };
  const client = new QueryClient();
  const drawer = (open: boolean) => (
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={{ ...enCommon, ...enNavigation, ...enAssets }}>
        <ValuationDrawer open={open} onOpenChange={state.onOpenChange} asset={asset} />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  const view = render(drawer(false));
  vi.setSystemTime(new Date(2026, 6, 12, 0, 5));
  view.rerender(drawer(true));
  await userEvent.click(screen.getByRole("button", { name: m.valuation.save }));

  await waitFor(() => assert.equal(state.save.mock.calls[0]?.[0].payload.date, "2026-07-12"));
});

const m = enAssets.assets;

function renderDrawer(
  valuation?: ManualAssetValuation,
  { currency = "EUR", value: initial = 250_000 } = {},
) {
  const client = new QueryClient();
  const drawer = (value: number) => (
    <QueryClientProvider client={client}>
      <NextIntlClientProvider
        locale="en"
        messages={{ ...enCommon, ...enNavigation, ...enAssets }}
      >
        <ValuationDrawer
          open
          onOpenChange={state.onOpenChange}
          asset={{ currency, manualAssetKey: 5, value }}
          valuation={valuation}
        />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  const view = render(drawer(initial));
  return (value: number) => view.rerender(drawer(value));
}

test("keeps a valuation draft when the asset value refreshes", async () => {
  const user = userEvent.setup();
  const refresh = renderDrawer();
  const value = screen.getByLabelText<HTMLInputElement>(new RegExp(m.valuation.value));
  const note = screen.getByLabelText<HTMLInputElement>(m.valuation.note);
  await user.clear(value);
  await user.type(value, "265000");
  await user.type(note, "Agent estimate");
  refresh(255_000);
  assert.equal(value.value, "265000");
  assert.equal(note.value, "Agent estimate");
});

test.each([
  ["EUR", "192135.28"],
  ["JPY", "192135"],
  ["KWD", "192135.284"],
])("a new valuation in %s starts in the currency's own decimals", (currency, rounded) => {
  renderDrawer(undefined, { currency, value: 192_135.2842 });
  const value = screen.getByLabelText<HTMLInputElement>(new RegExp(m.valuation.value));
  assert.equal(value.value, rounded);
});

test("a correction starts from the value as it is stored", () => {
  const stored = {
    manualAssetValuationKey: 9,
    date: "2026-05-01",
    note: null,
    value: 184_000.1234,
  } as ManualAssetValuation;
  renderDrawer(stored, { currency: "JPY" });
  const value = screen.getByLabelText<HTMLInputElement>(new RegExp(m.valuation.value));
  assert.equal(value.value, "184000.1234");
});

test("Update value records today's value, starting from the current one, and says it is no transaction", async () => {
  state.save.mockResolvedValue({});
  const user = userEvent.setup();
  renderDrawer();

  screen.getByText(m.valuation.description);
  const value = screen.getByLabelText(new RegExp(m.valuation.value));
  assert.equal((value as HTMLInputElement).value, "250000");
  await user.clear(value);
  await user.type(value, "265000");
  await user.type(screen.getByLabelText(m.valuation.note), "  Agent estimate ");
  await user.click(screen.getByRole("button", { name: m.valuation.save }));

  await waitFor(() => assert.equal(state.save.mock.calls.length, 1));
  assert.deepEqual(state.save.mock.calls[0][0], {
    manualAssetId: 5,
    valuationId: undefined,
    payload: {
      value: 265_000,
      date: dayString(new Date()),
      note: "Agent estimate",
    },
  });
  assert.deepEqual(state.onOpenChange.mock.calls, [[false]]);
});

test("editing a valuation corrects that one, on its own date", async () => {
  state.save.mockResolvedValue({});
  const user = userEvent.setup();
  renderDrawer({
    manualAssetValuationKey: 42,
    date: "2025-01-10",
    value: 200_000,
    note: "Purchase",
  });

  screen.getByRole("heading", { name: m.valuation.editTitle });
  const value = screen.getByLabelText(new RegExp(m.valuation.value));
  await user.clear(value);
  await user.type(value, "199500");
  await user.click(screen.getByRole("button", { name: m.valuation.save }));

  await waitFor(() => assert.equal(state.save.mock.calls.length, 1));
  assert.deepEqual(state.save.mock.calls[0][0], {
    manualAssetId: 5,
    valuationId: 42,
    payload: { value: 199_500 },
  });
});

test("a negative value is refused before asking the API", async () => {
  const user = userEvent.setup();
  renderDrawer();

  const value = screen.getByLabelText(new RegExp(m.valuation.value));
  await user.clear(value);
  await user.type(value, "-1");
  await user.click(screen.getByRole("button", { name: m.valuation.save }));

  await screen.findByText(m.validation.negative);
  assert.equal(state.save.mock.calls.length, 0);
});

test("saving a valuation without a change sends nothing and closes", async () => {
  const user = userEvent.setup();
  renderDrawer({ manualAssetValuationKey: 42, date: "2025-01-10", value: 200_000, note: "Purchase" });
  await user.click(screen.getByRole("button", { name: m.valuation.save }));
  await waitFor(() => assert.deepEqual(state.onOpenChange.mock.calls, [[false]]));
  assert.equal(state.save.mock.calls.length, 0);
});

test("a note put back after an unanswered save is sent, and the rest is not", async () => {
  state.save.mockRejectedValueOnce(new Error("Network Error")).mockResolvedValue({});
  const user = userEvent.setup();
  renderDrawer({ manualAssetValuationKey: 42, date: "2025-01-10", value: 200_000, note: "Purchase" });
  const note = screen.getByLabelText(m.valuation.note);
  await user.type(note, "s");
  await user.click(screen.getByRole("button", { name: m.valuation.save }));
  await user.type(note, "{Backspace}");
  await user.click(screen.getByRole("button", { name: m.valuation.save }));
  await waitFor(() => assert.equal(state.save.mock.calls.length, 2));
  assert.deepEqual(state.save.mock.calls.map(([request]) => request.payload), [{ note: "Purchases" }, { note: "Purchase" }]);
});
