// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { useState } from "react";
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
const unknownMessage = messages["ticker-unknown-without-market-data"];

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

const group = (id: number, brokerAssetName: string) => ({
  candidates: [],
  id,
  identity: { brokerAssetName },
  status: "unmatched" as const,
});

test("takes typed tickers without market data and keeps the one the server doesn't know", async () => {
  const user = userEvent.setup();
  vi.spyOn(api, "get").mockRejectedValue(noMarketData);
  const saved: Record<number, string> = {};
  vi.spyOn(api, "patch").mockImplementation(async (_url, body) => {
    const { decisions } = body as {
      decisions: { groupId: number; symbol: string }[];
    };
    if (decisions.some(({ symbol }) => symbol === "NOPE")) throw noMarketData;
    for (const { groupId, symbol } of decisions) saved[groupId] = symbol;
    return { data: {} };
  });

  const groups = [group(1, "Chips Inc"), group(2, "Mystery Corp")];
  const readPreview = () =>
    ({
      assetGroups: groups.map((item) =>
        saved[item.id] ? { ...item, status: "selected" } : item,
      ),
      rows: {},
      status: "needs_asset_review",
    }) as unknown as PortfolioImportSessionPreviewResponse;
  function Review() {
    const [preview, setPreview] = useState(readPreview);
    return (
      <PortfolioImportAssetReviewStep
        importSessionId={12}
        onPreviewRefetch={async () => setPreview(readPreview())}
        preview={preview}
      />
    );
  }
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <Review />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );

  const fields = () =>
    screen.getAllByLabelText(
      messages["portfolio-import-external-symbol-search-title"],
    );
  const save = () => screen.getByRole("button", { name: messages.save });
  await user.type(fields()[0]!, "amd");
  await screen.findByText(messages["ticker-search-unavailable-type-it"]);
  expect(save()).toHaveProperty("disabled", true);
  await user.type(fields()[1]!, "nope");
  await waitFor(() => expect(save()).toHaveProperty("disabled", false));
  await user.click(save());

  await screen.findByText(unknownMessage);
  expect(saved).toEqual({ 1: "AMD" });
  expect(fields()).toHaveLength(1);
  expect(fields()[0]).toHaveProperty("value", "nope");
  expect(fields()[0]!.getAttribute("aria-invalid")).toBe("true");
  expect(
    screen.queryByText(messages["portfolio-import-asset-review-error-title"]),
  ).toBeNull();
  expect(toastError).not.toHaveBeenCalled();

  await user.clear(fields()[0]!);
  expect(screen.queryByText(unknownMessage)).toBeNull();
  await user.type(fields()[0]!, "vwce.de");
  await user.click(save());
  await waitFor(() => expect(saved).toEqual({ 1: "AMD", 2: "VWCE.DE" }));
  expect(screen.queryByText(unknownMessage)).toBeNull();
});
