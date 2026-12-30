// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test, vi } from "vitest";

import messages from "../../messages/en/common.json";
import { LegacyBankMigrationBanner } from "./LegacyBankMigrationBanner";

const overview = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/banking/useLegacyBankMigration", () => ({
  useLegacyBankMigrationOverview: overview,
}));

afterEach(cleanup);

test("the connections link remains through a pending match and clears after migration", () => {
  const banner = () => (
    <NextIntlClientProvider locale="en" messages={messages}>
      <LegacyBankMigrationBanner />
    </NextIntlClientProvider>
  );
  overview.mockReturnValue({ data: undefined });
  const view = render(banner());
  assert.equal(screen.queryByRole("alert"), null);
  for (const data of [
    { legacyAccountCount: 1, pending: [] },
    {
      legacyAccountCount: 0,
      pending: [{ bankName: "Example", connectionKey: 1 }],
    },
  ]) {
    overview.mockReturnValue({ data });
    view.rerender(banner());
    const link = screen.getByRole("link", {
      name: messages["legacy-bank-migration"].open,
    });
    assert.match(
      link.getAttribute("href") ?? "",
      /\/settings\?tab=connections$/,
    );
  }
  overview.mockReturnValue({ data: { legacyAccountCount: 0, pending: [] } });
  view.rerender(banner());
  assert.equal(screen.queryByRole("alert"), null);
});
