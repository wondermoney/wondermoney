// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test } from "vitest";

import { ObjectHeader } from "@/components/ui/ObjectHeader";
import { setStoredPrivacyMode } from "@/lib/privacy/privacy-test-utils";

import enCommon from "../../messages/en/common.json";
import ptCommon from "../../messages/pt/common.json";
import ptNavigation from "../../messages/pt/navigation.json";
import { AccountBankUnavailable } from "./AccountBankUnavailable";

afterEach(() => {
  cleanup();
  setStoredPrivacyMode(false);
});

function renderNotice(
  bankUnavailableSince: string | null | undefined,
  locale: "en" | "pt" = "en",
) {
  return render(
    <NextIntlClientProvider
      locale={locale}
      messages={locale === "en" ? enCommon : ptCommon}
      timeZone="UTC"
    >
      <AccountBankUnavailable bankUnavailableSince={bankUnavailableSince} />
    </NextIntlClientProvider>,
  );
}

test("says since when the bank no longer gives access to the account", () => {
  renderNotice("2026-12-01T06:00:00.000Z");

  assert.match(
    screen.getByTestId("account-bank-unavailable").textContent ?? "",
    /Dec 1, 2026/,
  );
});

test("speaks the reader's language", () => {
  renderNotice("2026-12-01T06:00:00.000Z", "pt");

  const text = screen.getByTestId("account-bank-unavailable").textContent ?? "";
  assert.match(text, /dez/i);
  assert.match(text, /partilhar/);
});

test("says nothing while the bank gives access, or without a date to give", () => {
  renderNotice(null);
  renderNotice(undefined);
  renderNotice("garbage");
  renderNotice("2026-02-30T06:00:00.000Z");

  assert.ok(!screen.queryByTestId("account-bank-unavailable"));
});

test("keeps the localized link accessible while the account balance is masked", () => {
  setStoredPrivacyMode(true);
  const { container } = render(
    <NextIntlClientProvider
      locale="pt"
      messages={{ ...ptCommon, ...ptNavigation }}
      timeZone="UTC"
    >
      <ObjectHeader
        title="Conta"
        currency="EUR"
        value={2345.67}
        provenance={
          <AccountBankUnavailable
            bankUnavailableSince="2026-12-01T12:00:00Z"
            canReview
          />
        }
      />
    </NextIntlClientProvider>,
  );
  assert.ok(container.querySelector("[data-amount-hidden]"));
  assert.doesNotMatch(container.innerHTML, /345[,.]67/);
  const link = screen.getByRole("link", { name: /Rever ligações bancárias/ });
  assert.equal(link.getAttribute("href"), "/pt/settings?tab=connections");
});
