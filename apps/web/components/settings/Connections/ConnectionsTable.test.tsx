// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { toast } from "sonner";
import { afterEach, beforeAll, test, vi } from "vitest";

import api from "@/lib/api/api";
import type { EnableBankingRequisition, GoCardlessRequisition } from "@/lib/api/user/useRequisitions";

import deCommon from "../../../messages/de/common.json";
import enCommon from "../../../messages/en/common.json";
import frCommon from "../../../messages/fr/common.json";
import ConnectionsTable from "./ConnectionsTable";

/*
 * Settings → Bank connections lists the accounts each bank connection brought in. An account
 * without a name (none stored, or only spaces) is listed as "Unknown", never as an empty bullet.
 */

vi.mock("@/lib/api/api", () => ({
  default: {
    delete: vi.fn(),
    get: vi.fn(() => Promise.reject(new Error("no request expected"))),
    post: vi.fn(),
  },
}));

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  window.matchMedia ??= ((query: string) => ({
    matches: true,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});

afterEach(cleanup);

function renderTable(data: Parameters<typeof ConnectionsTable>[0]["data"], locale: "en" | "fr" | "de" = "en") {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <NextIntlClientProvider locale={locale} messages={{ de: deCommon, en: enCommon, fr: frCommon }[locale]} timeZone="UTC">
        <ConnectionsTable data={data} />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

function requisition(accounts: GoCardlessRequisition["accounts"]): GoCardlessRequisition {
  return {
    accounts,
    createdAt: "2026-07-01T00:00:00.000Z",
    expiresAt: "2027-01-01T00:00:00.000Z",
    nordigenRequisitionKey: 1,
    provider: "GoCardless",
    requisitionId: "req-1",
    status: "LN",
    updatedAt: "2026-07-02T00:00:00.000Z",
  };
}

test("lists an account without a name as Unknown, not as an empty bullet", () => {
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <NextIntlClientProvider locale="en" messages={enCommon} timeZone="UTC">
        <ConnectionsTable
          data={[
            requisition([
              { accountKey: 11, accountName: "Everyday checking" },
              { accountKey: 12, accountName: null },
              { accountKey: 13, accountName: "   " },
            ]),
          ]}
        />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );

  const row = screen.getAllByRole("row")[1]!;
  assert.deepEqual(
    within(row)
      .getAllByRole("listitem")
      .map((item) => item.textContent),
    ["Everyday checking", enCommon.unknown, enCommon.unknown],
  );
});

function endedConnection(enableBankingConnectionKey: number): EnableBankingRequisition {
  return {
    accounts: [{ accountKey: enableBankingConnectionKey * 10, accountName: "Visa Classic" }],
    aspspCountry: "PT",
    aspspName: "Banco Exemplo",
    consentStatus: "expired",
    createdAt: "2026-07-01T00:00:00.000Z",
    daysUntilExpiry: 0,
    enableBankingConnectionKey,
    expiresAt: "2026-12-01T00:00:00.000Z",
    institution: { country: "PT", logoUrl: null, name: "Banco Exemplo" },
    provider: "EnableBanking",
    status: "expired",
    updatedAt: "2026-07-02T00:00:00.000Z",
  };
}

// Two connections to one bank can both wait for a Reconnect; the API takes accounts by name only
// from the one the person chose, so the link says which.
test("starts a Reconnect naming the connection whose Reconnect was pressed", async () => {
  vi.mocked(api.get).mockResolvedValue({ data: [{ country: "PT", id: "bank-id", logo: null, name: "Banco Exemplo" }] });
  vi.mocked(api.post).mockResolvedValue({ data: { redirectUrl: "https://bank.example/consent" } });
  renderTable([endedConnection(7), endedConnection(8)]);

  const secondRow = screen.getAllByRole("row")[2]!;
  fireEvent.click(within(secondRow).getByRole("button", { name: enCommon.reconnect }));

  await waitFor(() => assert.equal(vi.mocked(api.post).mock.calls.length, 1));
  assert.deepEqual(vi.mocked(api.post).mock.calls[0], ["/v1/banking/bank/bank-id/start", { reconnectConnectionId: 8 }]);
});

test("a Reconnect refused because of the key says so, with the way to the settings", async () => {
  const toastError = vi.spyOn(toast, "error");
  vi.mocked(api.get).mockResolvedValue({ data: [{ country: "PT", id: "bank-id", logo: null, name: "Banco Exemplo" }] });
  vi.mocked(api.post).mockRejectedValue(Object.assign(new Error("Refused"), { response: { data: { code: "enable_banking_credential_refused" }, status: 400 } }));
  renderTable([endedConnection(7)]);

  fireEvent.click(screen.getByRole("button", { name: enCommon.reconnect }));

  await waitFor(() => assert.deepEqual(toastError.mock.calls, [[enCommon.bankProviderApplicationInactive.bodyKeyRefused]]));
});

test("says when a connection expires in the app's language", () => {
  const inTenDays = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000).toISOString();
  renderTable([{ ...requisition([]), expiresAt: inTenDays }], "fr");

  assert.ok(screen.getByText("dans 10 jours"));
  cleanup();
  renderTable([{ ...requisition([]), expiresAt: inTenDays }], "de");

  assert.ok(screen.getByText("in 10 Tagen"));
});

test("a household viewer can read a connection's sync history, not reconnect or remove it", () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={enCommon} timeZone="UTC">
        <ConnectionsTable data={[endedConnection(7)]} readOnly />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );

  assert.deepEqual(
    within(screen.getAllByRole("row")[1]!)
      .getAllByRole("button")
      .map((button) => button.textContent),
    [enCommon["bank-sync"].history.action],
  );
});
