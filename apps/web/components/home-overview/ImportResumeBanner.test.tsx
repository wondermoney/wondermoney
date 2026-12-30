// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test, vi } from "vitest";

import type { UnfinishedImport } from "@/lib/api/transaction-import/useUnfinishedImport";

import messages from "../../messages/en/common.json";
import { ImportResumeBanner } from "./ImportResumeBanner";

const state = vi.hoisted(() => ({
  session: null as UnfinishedImport | null,
  track: vi.fn(),
  writer: true,
}));
vi.mock("@/components/activation/useFirstAccountChoices", () => ({
  useConfirmedWriter: () => state.writer,
}));
vi.mock("@/lib/api/instance/useInstance", () => ({ useConfirmedFeature: () => true }));
vi.mock("@/lib/analytics/track", () => ({ track: state.track }));
vi.mock("@/lib/api/account/useAccounts", () => ({
  default: () => ({ data: { accounts: [{ accountKey: 3 }] } }),
}));
vi.mock("@/lib/api/transaction-import/useUnfinishedImport", () => ({
  useUnfinishedImport: () => ({ data: state.session, refetch: vi.fn() }),
}));
vi.mock("@/components/account/AccountTransactionImportModal", () => ({
  default: ({ resume }: { resume: UnfinishedImport }) => (
    <div>Statement {resume.id}</div>
  ),
}));
vi.mock("@/components/portfolio/PortfolioTransactionImportModal", () => ({
  default: ({ resume }: { resume: UnfinishedImport }) => (
    <div>Portfolio {resume.id}</div>
  ),
}));

const until = new Date(Date.now() + 60_000).toISOString();
const statement = {
  format: "pdf",
  id: "session",
  kind: "transactions",
  until,
} as const;
const portfolio = {
  format: "positions",
  id: 8,
  kind: "portfolio",
  until,
} as const;
const mount = () =>
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <ImportResumeBanner />
    </NextIntlClientProvider>,
  );

afterEach(() => {
  cleanup();
  state.track.mockClear();
  state.session = null;
  state.writer = true;
  vi.unstubAllGlobals();
});

test.each([statement, portfolio])("a cached $kind resume is withdrawn on role loss", session => {
  state.session = session;
  const view = mount();
  assert.ok(screen.getByRole("button", { name: messages.importRecovery.resume }));
  state.writer = false;
  view.rerender(
    <NextIntlClientProvider locale="en" messages={messages}>
      <ImportResumeBanner />
    </NextIntlClientProvider>,
  );
  assert.equal(screen.queryAllByRole("button").length, 0);
});

test.each([
  [statement, "Statement session"],
  [portfolio, "Portfolio 8"],
] as const)(
  "reopens %j in place without putting the session into a URL or telemetry",
  async (session, expected) => {
    state.session = session;
    const href = window.location.href;
    mount();
    await userEvent.click(
      screen.getByRole("button", { name: messages.importRecovery.resume }),
    );
    await screen.findByText(expected);
    assert.equal(window.location.href, href);
    assert.deepEqual(
      state.track.mock.calls,
      ["shown", "clicked"].map((action) => [
        "in_app_nudge_interacted",
        { action, nudge: "import_resume" },
      ]),
    );
  },
);

test("dismissal lasts across visits for only the dismissed session", async () => {
  const values = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  });
  assert.equal(mount().container.textContent, "");
  cleanup();
  state.session = statement;
  mount();
  await userEvent.click(screen.getByRole("button", { name: messages.dismiss }));
  assert.equal(screen.queryByText(messages.importRecovery.resume), null);
  cleanup();
  assert.equal(mount().container.textContent, "");
  cleanup();
  state.session = portfolio;
  mount();
  screen.getByText(messages.importRecovery.resume);
  assert.deepEqual(
    state.track.mock.calls.map(([, props]) => props.action),
    ["shown", "dismissed", "shown"],
  );
});
