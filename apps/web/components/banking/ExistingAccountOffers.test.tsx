// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, test, vi } from "vitest";

import api from "@/lib/api/api";
import type { ExistingAccountOffer } from "@/lib/api/banking/useExistingAccountOffers";

import enCommon from "../../messages/en/common.json";
import ExistingAccountOffers from "./ExistingAccountOffers";

/*
 * A bank link that found an account another member already linked (a joint account) added nothing
 * for it and waits for the person: use the household's account, or add a separate copy. The prompt
 * names the account and who linked it, and sends the choice for that offer.
 */

const household = vi.hoisted(() => ({ viewer: false }));
vi.mock("@/lib/household/useHouseholdWriteAccess", () => ({
  useHouseholdWriteAccess: () => ({
    viewer: household.viewer,
    canWrite: !household.viewer,
  }),
}));

vi.mock("@/lib/api/api", () => ({
  default: { get: vi.fn(), post: vi.fn() },
}));

const offer: ExistingAccountOffer = {
  connectionId: 7,
  currency: "EUR",
  existingAccount: { accountName: "Our joint account" },
  ibanEnding: "0154",
  institutionName: "Banco Exemplo",
  linkedBy: { firstName: "Ana", lastName: "Sousa" },
  offerId: 42,
  sessionAccountName: "Conta Ordenado",
};

let offers: ExistingAccountOffer[] = [];

beforeEach(() => {
  offers = [offer];
  vi.mocked(api.get).mockImplementation((url: string) => {
    // The prompt also asks for a Reconnect's card questions (none here).
    if (url === "/v1/banking/reconnect-card-questions") {
      return Promise.resolve({ data: { questions: [] } });
    }
    assert.equal(url, "/v1/banking/existing-account-offers");
    return Promise.resolve({ data: { offers } });
  });
  vi.mocked(api.post).mockReset();
  household.viewer = false;
});

afterEach(cleanup);

function renderOffers() {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <NextIntlClientProvider locale="en" messages={enCommon} timeZone="UTC">
        <ExistingAccountOffers />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

test("names the household's account and who linked it", async () => {
  renderOffers();

  const text = (await screen.findByRole("status")).textContent ?? "";
  assert.match(text, /Our joint account/);
  assert.match(text, /Ana/);
  assert.match(text, /0154/);
});

test("sends the person's choice for that offer", async () => {
  vi.mocked(api.post).mockResolvedValue({
    data: { accountKey: 3, choice: "use_existing" },
  });
  renderOffers();

  fireEvent.click(
    await screen.findByRole("button", { name: "Use existing account" }),
  );

  await waitFor(() => assert.equal(vi.mocked(api.post).mock.calls.length, 1));
  assert.deepEqual(vi.mocked(api.post).mock.calls[0], [
    "/v1/banking/existing-account-offers/42",
    { choice: "use_existing" },
  ]);
});

test("can add a separate copy instead", async () => {
  vi.mocked(api.post).mockResolvedValue({
    data: { accountKey: 9, choice: "add_separate" },
  });
  renderOffers();

  fireEvent.click(
    await screen.findByRole("button", { name: "Add separate copy" }),
  );

  await waitFor(() => assert.equal(vi.mocked(api.post).mock.calls.length, 1));
  assert.deepEqual(vi.mocked(api.post).mock.calls[0]?.[1], {
    choice: "add_separate",
  });
});

test("says when the household's account is gone, so the person can add their own", async () => {
  vi.mocked(api.post).mockRejectedValue({
    response: { data: { code: "existing_account_unavailable" } },
  });
  renderOffers();

  fireEvent.click(
    await screen.findByRole("button", { name: "Use existing account" }),
  );

  const alert = await screen.findByRole("alert");
  assert.match(alert.textContent ?? "", /no longer in your household/);
});

test("shows nothing with nothing to decide", async () => {
  offers = [];
  const { container } = renderOffers();

  await waitFor(() =>
    assert.equal(vi.mocked(api.get).mock.calls.length > 0, true),
  );
  assert.equal(container.textContent, "");
});

test("offers a household viewer no choice", async () => {
  household.viewer = true;
  renderOffers();

  await screen.findByRole("status");
  assert.equal(screen.queryByRole("button"), null);
});

test("says when the bank connection has ended before a copy can be added", async () => {
  vi.mocked(api.post).mockRejectedValue({
    response: { data: { code: "existing_account_offer_connection_ended" } },
  });
  renderOffers();

  fireEvent.click(
    await screen.findByRole("button", { name: "Add separate copy" }),
  );

  const alert = await screen.findByRole("alert");
  assert.match(alert.textContent ?? "", /Connect the bank again/);
});
