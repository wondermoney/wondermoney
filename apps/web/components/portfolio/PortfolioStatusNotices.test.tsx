// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen } from "@testing-library/react";
import { createTranslator, NextIntlClientProvider } from "next-intl";
import { afterEach, test } from "vitest";

import type { LegacyPortfolioHistoryStatus } from "@/lib/api/portfolio/usePortfolioHistoryStatus";

import de from "../../messages/de/common.json";
import messages from "../../messages/en/common.json";
import es from "../../messages/es/common.json";
import fr from "../../messages/fr/common.json";
import it from "../../messages/it/common.json";
import pt from "../../messages/pt/common.json";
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

test.each([
  ["en", messages, "1 asset", "3 assets"],
  ["pt", pt, "1 ativo", "3 ativos"],
  ["es", es, "1 activo", "3 activos"],
  ["it", it, "1 titolo", "3 titoli"],
  ["fr", fr, "1 actif", "3 actifs"],
  ["de", de, "1 Wertpapier", "3 Wertpapiere"],
])("counts the assets still being processed in %s", (locale, texts, one, three) => {
  const t = createTranslator({ locale, messages: texts as typeof messages });
  for (const key of [
    "portfolio-history-processing-description",
    "portfolio-history-processing-compact",
  ] as const) {
    assert.match(t(key, { assetsPending: 1 }), new RegExp(`${one}(?!\\p{L})`, "u"));
    assert.match(t(key, { assetsPending: 3 }), new RegExp(`${three}(?!\\p{L})`, "u"));
  }
});
