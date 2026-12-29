// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, test, vi } from "vitest";

import type { BankingAlert } from "@/lib/api/banking/useBankingAlerts";

import homeMessages from "../../messages/en/home.json";
import ptHomeMessages from "../../messages/pt/home.json";
import { BANK_ALERTS_DISMISSED_KEY } from "./bank-alerts";
import { BankAlertsBanner } from "./BankAlertsBanner";

const state = vi.hoisted(() => ({
  query: { data: undefined } as { data?: { alerts: BankingAlert[] }; isError?: boolean },
}));

vi.mock("@/lib/api/banking/useBankingAlerts", () => ({
  default: () => state.query,
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children, ...props }: { href: string; children: unknown }) => (
    <a href={href} {...props}>
      {children as React.ReactNode}
    </a>
  ),
}));

function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (key) => data.get(key) ?? null,
    key: (index) => [...data.keys()][index] ?? null,
    removeItem: (key) => void data.delete(key),
    setItem: (key, value) => void data.set(key, String(value)),
  };
}

const alert = (overrides: Partial<BankingAlert> & Pick<BankingAlert, "id" | "kind">): BankingAlert => ({
  institutionName: "Millennium BCP",
  bankId: "BCP",
  expiresAt: null,
  daysUntilExpiry: null,
  failingSince: null,
  ...overrides,
});

function renderBanner(locale: "en" | "pt" = "en") {
  return render(
    <NextIntlClientProvider locale={locale} messages={locale === "pt" ? ptHomeMessages : homeMessages}>
      <BankAlertsBanner />
    </NextIntlClientProvider>,
  );
}

beforeEach(() => {
  Object.defineProperty(window, "localStorage", { configurable: true, value: memoryStorage() });
});
afterEach(() => {
  cleanup();
  state.query = { data: undefined };
});

test("renders nothing while loading or with no alerts", () => {
  renderBanner();
  assert.equal(screen.queryByRole("status"), null);

  cleanup();
  state.query = { data: { alerts: [] } };
  renderBanner();
  assert.equal(screen.queryByRole("status"), null);
});

test("hides stale alerts after a failed refresh", () => {
  state.query = { isError: true, data: { alerts: [alert({ id: "rev", kind: "consent_revoked" })] } };
  renderBanner();
  assert.ok(!screen.queryByRole("status"));
});

test("a missing countdown does not imply access ends within a day", () => {
  state.query = { data: { alerts: [alert({ id: "exp", kind: "consent_expiring" })] } };
  renderBanner();
  const banner = screen.getByRole("status", { name: "Bank connection alerts" });
  assert.match(banner.textContent ?? "", /Access to Millennium BCP ends soon\./);
});

test("names the bank and the days left, counts the rest, and links to connections", () => {
  state.query = {
    data: {
      alerts: [
        alert({ id: "sync", kind: "sync_failing", institutionName: "CGD", failingSince: "2026-11-01T12:00:00Z" }),
        alert({ id: "exp", kind: "consent_expiring", daysUntilExpiry: 1 }),
      ],
    },
  };
  renderBanner();

  const banner = screen.getByRole("status", { name: "Bank connection alerts" });
  assert.match(banner.textContent ?? "", /Access to Millennium BCP ends in 1 day\./);
  assert.match(banner.textContent ?? "", /And 1 more connection needs attention\./);
  assert.equal(
    screen.getByRole("link", { name: "Reconnect" }).getAttribute("href"),
    "/settings?tab=connections",
  );
});

test("says when an access ended, links to connections and can be dismissed", async () => {
  state.query = { data: { alerts: [alert({ id: "ended", kind: "access_ended", expiresAt: "2025-11-01T12:00:00Z" })] } };
  renderBanner();

  assert.match(
    screen.getByRole("status").textContent ?? "",
    /WonderMoney's access to Millennium BCP ended on Nov 1, 2025\. Reconnect to keep your accounts up to date\./,
  );
  assert.equal(
    screen.getByRole("link", { name: "Reconnect" }).getAttribute("href"),
    "/settings?tab=connections",
  );
  await userEvent.click(screen.getByRole("button", { name: "Dismiss" }));
  assert.equal(screen.queryByRole("status"), null);
});

test("ends the sentence about an ended access with one dot in Portuguese", () => {
  const expiresAt = `${new Date().getFullYear()}-12-22T12:00:00Z`;
  state.query = { data: { alerts: [alert({ id: "ended", kind: "access_ended", expiresAt })] } };
  renderBanner("pt");

  assert.match(screen.getByRole("status").textContent ?? "", /terminou a 22 de dez\. Volta a ligar/);
});

test("points a sync Enable Banking refuses to the bank provider settings first, then a reconnect and the setup guide", () => {
  state.query = {
    data: {
      alerts: [alert({ id: "app", kind: "sync_failing", action: "fix-provider-application", failingSince: "2026-11-01T12:00:00Z" })],
    },
  };
  renderBanner();

  const links = screen.getAllByRole("link");
  assert.deepEqual(
    links.slice(0, 2).map((link) => [link.textContent, link.getAttribute("href")]),
    [
      ["Bank provider settings", "/settings?tab=bank-provider"],
      ["Reconnect", "/settings?tab=connections"],
    ],
  );
  assert.match(
    screen.getByRole("link", { name: "Setup guide" }).getAttribute("href") ?? "",
    /\/en\/docs\/start-here\/connect-first-bank-account$/,
  );
});

test.each(["2026-11-01T12:00:00Z", null])("explains when a bank is not responding with a failure date of %s", (failingSince) => {
  const failingAlert = {
    ...alert({ id: "outage", kind: "sync_failing", failingSince }),
    reason: "bank-not-responding" as const,
  };
  state.query = { data: { alerts: [failingAlert] } };
  renderBanner();

  const banner = screen.getByRole("status");
  assert.match(banner.textContent ?? "", /Millennium BCP isn’t responding/);
  assert.match(banner.textContent ?? "", /If this continues, try reconnecting/);
  assert.ok(screen.getByRole("link", { name: "Reconnect" }));
});

test("dismissing hides the banner and stores the ids; a new episode id shows again", async () => {
  state.query = { data: { alerts: [alert({ id: "exp-7", kind: "consent_expiring", daysUntilExpiry: 7 })] } };
  renderBanner();

  await userEvent.click(screen.getByRole("button", { name: "Dismiss" }));

  assert.equal(screen.queryByRole("status"), null);
  assert.deepEqual(JSON.parse(window.localStorage.getItem(BANK_ALERTS_DISMISSED_KEY) ?? "null"), ["exp-7"]);

  cleanup();
  renderBanner();
  assert.equal(screen.queryByRole("status"), null);

  cleanup();
  state.query = { data: { alerts: [alert({ id: "exp-1", kind: "consent_expiring", daysUntilExpiry: 1 })] } };
  renderBanner();
  assert.match(screen.getByRole("status").textContent ?? "", /ends in 1 day/);
});

test("still renders and dismisses when storage is blocked", async () => {
  const blocked = {
    getItem: () => {
      throw new Error("blocked");
    },
    setItem: () => {
      throw new Error("blocked");
    },
  };
  Object.defineProperty(window, "localStorage", { configurable: true, value: blocked });
  state.query = { data: { alerts: [alert({ id: "rev", kind: "consent_revoked", institutionName: null })] } };
  renderBanner();

  assert.match(screen.getByRole("status").textContent ?? "", /Your bank ended access to your accounts\./);
  await userEvent.click(screen.getByRole("button", { name: "Dismiss" }));
  assert.equal(screen.queryByRole("status"), null);
});
