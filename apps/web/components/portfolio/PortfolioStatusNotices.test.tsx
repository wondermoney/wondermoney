// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test } from "vitest";

import type { LegacyPortfolioHistoryStatus } from "@/lib/api/portfolio/usePortfolioHistoryStatus";

import messages from "../../messages/en/common.json";
import PortfolioHistoryStatusBanner from "./PortfolioHistoryStatusBanner";
import PortfolioUnclassifiedHoldingsBanner from "./PortfolioUnclassifiedHoldingsBanner";

afterEach(cleanup);

function notices(status: LegacyPortfolioHistoryStatus, unclassified: boolean) {
  return (
    <NextIntlClientProvider locale="en" messages={messages}>
      <PortfolioHistoryStatusBanner
        status={{
          status,
          assetsTotal: 1,
          assetsReady: status === "ready" ? 1 : 0,
          assetsPending: status === "ready" ? 0 : 1,
          earliestRequiredDate: null,
          earliestSnapshotDate: null,
          latestSnapshotDate: null,
        }}
      />
      <PortfolioUnclassifiedHoldingsBanner
        holdings={unclassified ? [{ name: "Example fund", value: 1 }] : []}
      />
    </NextIntlClientProvider>
  );
}

test("history and classification warnings clear independently as data arrives", () => {
  const view = render(notices("processing", true));
  for (const status of ["processing", "partial", "unavailable"] as const) {
    view.rerender(notices(status, true));
    assert.equal(screen.getAllByRole("alert").length, 2);
    assert.ok(
      screen.getByRole("heading", {
        name: messages[`portfolio-history-${status}-title`],
      }),
    );
  }
  view.rerender(notices("ready", true));
  assert.equal(screen.getByRole("listitem").textContent, "Example fund");
  assert.ok(screen.getByRole("alert").contains(screen.getByRole("listitem")));
  view.rerender(notices("partial", false));
  assert.equal(screen.queryByRole("listitem"), null);
  assert.ok(screen.getByRole("alert"));
  view.rerender(notices("ready", false));
  assert.equal(screen.queryByRole("alert"), null);
});
