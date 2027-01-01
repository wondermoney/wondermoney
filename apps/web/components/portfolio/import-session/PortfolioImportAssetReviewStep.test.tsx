// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeAll, expect, test, vi } from "vitest";

import api from "@/lib/api/api";
import type { PortfolioImportSessionPreviewResponse } from "@/lib/api/portfolio/importSessionTypes";

import messages from "../../../messages/en/common.json";
import { PortfolioImportAssetReviewStep } from "./PortfolioImportAssetReviewStep";

const toastError = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: { error: toastError } }));

const noMarketData = {
  response: { data: { code: "feature_disabled" }, status: 501 },
};

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  toastError.mockReset();
});

const listing = (symbol: string, name: string, extra: object = {}) => ({
  currency: "USD",
  exchange: null,
  financialAssetId: symbol.length,
  isin: null,
  name,
  symbol,
  type: "Stock",
  ...extra,
});
const AIR = listing("AIR", "AAR Corp.", { isin: "US0003611052" });
const AIRBUS = listing("AIR.PA", "Airbus SE", {
  currency: "EUR",
  exchange: "XPAR",
  isin: "NL0000235190",
});
const LONDON = listing("LSE.L", "London Example plc", { currency: "GBX" });

type Identity = { brokerAssetName: string; currency?: string; isin?: string };

/** A review on a server without market data, which has AIR and AIR.PA. */
function renderReview(...identities: Identity[]) {
  return renderGroups(identities.map((identity) => ({ identity })));
}

function renderGroups(groups: { candidates?: object[]; identity: Identity }[]) {
  const get = vi.spyOn(api, "get").mockImplementation(async (url, config) => {
    if (!url.endsWith("/known")) throw noMarketData;
    const symbol = (config?.params as { symbol: string }).symbol.toUpperCase();
    const results = [AIR, AIRBUS, LONDON].filter(
      (item) => item.symbol === symbol || item.symbol.startsWith(`${symbol}.`),
    );
    return { data: { results } };
  });
  const patch = vi.spyOn(api, "patch").mockResolvedValue({ data: {} });
  const preview = {
    assetGroups: groups.map(({ candidates = [], identity }, index) => ({
      candidates,
      id: index + 1,
      identity,
      status: "unmatched",
    })),
    rows: {},
    status: "needs_asset_review",
  } as unknown as PortfolioImportSessionPreviewResponse;
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <PortfolioImportAssetReviewStep
          importSessionId={12}
          onPreviewRefetch={async () => undefined}
          preview={preview}
        />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  return { get, patch, user: userEvent.setup() };
}

const fields = () =>
  screen.getAllByLabelText(
    messages["portfolio-import-external-symbol-search-title"],
  );
const save = () => screen.getByRole("button", { name: messages.save });

test("shows what a typed ticker stands for, and saves the listing that was confirmed", async () => {
  const { patch, user } = renderReview({
    brokerAssetName: "Airbus",
    currency: "EUR",
    isin: "NL0000235190",
  });
  await user.type(fields()[0]!, "air");
  await screen.findByText(messages["ticker-search-unavailable-type-it"]);
  await screen.findByText("aar corp.");
  expect(screen.getByText("XPAR · EUR")).toBeTruthy();
  expect(save()).toHaveProperty("disabled", true);

  await user.click(screen.getByText("airbus se"));
  expect(screen.getByText("Airbus SE · XPAR · EUR")).toBeTruthy();
  expect(screen.queryByText(/trades in/)).toBeNull();
  await user.click(save());
  await waitFor(() => expect(patch).toHaveBeenCalled());
  expect(patch.mock.calls[0]?.[1]).toEqual({
    decisions: [
      {
        action: "use_external_symbol",
        confirmedAssetId: AIRBUS.financialAssetId,
        groupId: 1,
        symbol: "AIR.PA",
      },
    ],
  });
});

test("refuses a listing with another ISIN than the file's", async () => {
  const { user } = renderReview({
    brokerAssetName: "Airbus",
    isin: "NL0000235190",
  });
  await user.type(fields()[0]!, "air");
  await user.click(await screen.findByText("aar corp."));
  expect(screen.getByRole("alert").textContent).toBe(
    "AIR has the ISIN US0003611052, but the file says NL0000235190. Choose another ticker.",
  );
  expect(save()).toHaveProperty("disabled", true);
});

test.each(["portfolio-import-use-candidate", "portfolio-import-skip-group"] as const)(
  "forgets the refused listing after %s",
  async (action) => {
    const { user } = renderGroups([
      {
        candidates: [{ id: 5, name: "Airbus SE", provider: "eodhd", symbol: "AIR.DE" }],
        identity: { brokerAssetName: "Airbus", isin: "NL0000235190" },
      },
    ]);
    await user.type(fields()[0]!, "air");
    await user.click(await screen.findByText("aar corp."));
    expect(screen.getByRole("alert")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: messages[action] }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(save()).toHaveProperty("disabled", false);
  },
);

test("takes pence and pounds as one currency", async () => {
  const { user } = renderReview({ brokerAssetName: "London", currency: "GBP" });
  await user.type(fields()[0]!, "lse.l");
  await user.click(await screen.findByText("london example plc"));
  expect(screen.getByText("London Example plc · GBX")).toBeTruthy();
  expect(screen.queryByText(/trades in/)).toBeNull();
});

test("warns about another currency, and takes a pick back when the text changes", async () => {
  const { user } = renderReview({ brokerAssetName: "Airbus", currency: "USD" });
  await user.type(fields()[0]!, "air.pa");
  await user.click(await screen.findByText("airbus se"));
  expect(
    screen.getByText(
      "AIR.PA trades in EUR and the file says USD. That can be right, because some brokers settle in another currency. Check that it's the listing you bought.",
    ),
  ).toBeTruthy();
  expect(save()).toHaveProperty("disabled", false);
  await user.type(fields()[0]!, "{Backspace}");
  await waitFor(() => expect(save()).toHaveProperty("disabled", true));
  expect(screen.queryByText(/trades in/)).toBeNull();
});

test("keeps an unknown ticker on its asset with the reason when the connection is lost partway", async () => {
  const { get, patch, user } = renderReview(
    { brokerAssetName: "Mystery Corp" },
    { brokerAssetName: "Airbus" },
  );
  await user.type(fields()[0]!, "nopex");
  await screen.findByText(messages["ticker-unknown-without-market-data"]);

  get.mockRejectedValue(new Error("Network Error"));
  await user.type(fields()[1]!, "air");
  await screen.findByText(
    messages["portfolio-import-external-symbol-search-error"],
  );

  expect(
    screen.getByText(messages["ticker-unknown-without-market-data"]),
  ).toBeTruthy();
  expect(fields()[0]).toHaveProperty("value", "nopex");
  expect(save()).toHaveProperty("disabled", true);
  expect(patch).not.toHaveBeenCalled();
  expect(toastError).not.toHaveBeenCalled();
});
