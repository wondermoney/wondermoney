// @vitest-environment jsdom
import assert from "node:assert/strict";

import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test, vi } from "vitest";

import type { EnableBankingCredentialResponse } from "@/lib/api/user/useEnableBankingCredential";
import { openWithRouterHistory } from "@/lib/navigation/router-history-test-utils";

import homeMessages from "../../messages/en/home.json";
import { BankKeyWaitingCard } from "./BankKeyWaitingCard";

const copy = homeMessages.homeOverview.bankKeyWaiting;

const PENDING = { expiresAt: "2026-12-22T09:30:00.000Z" };

const h = vi.hoisted(() => ({
  credential: { data: null, isSuccess: true } as { data?: EnableBankingCredentialResponse; isSuccess: boolean },
  credentialRequired: true,
  track: vi.fn(),
  viewer: false,
  enabled: true,
  search: "",
  wizard: null as null | { entry: string; open: boolean; requestedStep?: string | null; onChooseBank: () => void; onOpenChange: (open: boolean) => void },
}));

vi.mock("./useFirstAccountChoices", () => ({ useConfirmedWriter: () => true }));
vi.mock("@/lib/analytics/track", () => ({ track: h.track }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(h.search) }));
vi.mock("@/lib/api/instance/useInstance", () => ({ useFeature: () => h.enabled, useInstanceKnown: () => true }));
vi.mock("@/lib/api/user/useEnableBankingCredential", () => ({ default: () => h.credential }));
vi.mock("@/lib/api/user/useBankLinkCredential", () => ({ default: () => ({ credentialRequired: h.credentialRequired }) }));
vi.mock("@/lib/household/useHouseholdWriteAccess", () => ({
  useHouseholdWriteAccess: () => ({
    viewer: h.viewer,
    canWrite: !h.viewer,
  }),
}));
vi.mock("@/components/settings/BankProvider/EnableBankingSetupWizard", () => ({
  default: (props: NonNullable<typeof h.wizard>) => {
    h.wizard = props;
    return props.open ? <div data-testid="setup-wizard" /> : null;
  },
}));
vi.mock("@/components/account/AccountCreateSyncModal", () => ({
  default: (props: { isOpen: boolean }) => (props.isOpen ? <div data-testid="bank-list" /> : null),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  h.credential = { data: null, isSuccess: true };
  h.credentialRequired = true;
  h.track.mockClear();
  h.viewer = false;
  h.enabled = true;
  h.search = "";
  h.wizard = null;
  window.history.replaceState(null, "", "/en");
});

function renderCard() {
  return render(
    <NextIntlClientProvider locale="en" messages={homeMessages} timeZone="UTC">
      <BankKeyWaitingCard />
    </NextIntlClientProvider>,
  );
}

const credential = (status: "active" | "invalid" | "pending", pending: typeof PENDING | null): EnableBankingCredentialResponse => ({
  applicationId: status === "pending" ? null : "3fa85f64-5717-4562-b3fc-2c963f66afa6",
  lastValidatedAt: null,
  lastValidationError: null,
  pending,
  status,
});

test("shows while a generated key waits for activation and none is active, with the day it lapses", () => {
  h.credential = { data: credential("pending", PENDING), isSuccess: true };
  renderCard();

  screen.getByText(copy.title);
  screen.getByText(/December 22/);
  screen.getByRole("button", { name: copy.continue });
});

test("a waiting replacement for a key that stopped working shows it too", () => {
  h.credential = { data: credential("invalid", PENDING), isSuccess: true };
  renderCard();

  screen.getByText(copy.title);
});

test.each([
  ["no key at all", { data: null, isSuccess: true }],
  ["an active key, even with a replacement waiting", { data: credential("active", PENDING), isSuccess: true }],
  ["an active key", { data: credential("active", null), isSuccess: true }],
  ["the key still loading", { data: undefined, isSuccess: false }],
] as const)("is not there with %s", (_name, state) => {
  h.credential = state;
  const view = renderCard();

  assert.equal(screen.queryByText(copy.title), null);
  assert.equal(view.container.innerHTML, "");
});

test("a cached pending key cannot offer setup after the provider is disabled", () => {
  h.enabled = false;
  h.credential = { data: credential("pending", PENDING), isSuccess: true };
  renderCard();
  assert.equal(screen.queryByText(copy.title), null);
  assert.equal(h.track.mock.calls.length, 0);
});

test("is not there for a household viewer, who cannot add a key", () => {
  h.credential = { data: credential("pending", PENDING), isSuccess: true };
  h.viewer = true;
  const view = renderCard();

  assert.equal(view.container.innerHTML, "");
});

test("is not there where the server's shared key covers the household", () => {
  h.credential = { data: credential("pending", PENDING), isSuccess: true };
  h.credentialRequired = false;
  const view = renderCard();

  assert.equal(view.container.innerHTML, "");
});

test("Continue opens the setup where the person left off, and it goes on to the bank list", async () => {
  h.credential = { data: credential("pending", PENDING), isSuccess: true };
  renderCard();

  await userEvent.click(screen.getByRole("button", { name: copy.continue }));

  screen.getByTestId("setup-wizard");
  assert.equal(h.wizard?.entry, "home_card");
  assert.equal(h.wizard?.requestedStep, null);
  act(() => h.wizard!.onChooseBank());
  screen.getByTestId("bank-list");
});

test("a link with ?bankKeyStep=activate opens the setup at that step, once, and leaves the address", () => {
  h.credential = { data: credential("pending", PENDING), isSuccess: true };
  h.search = "bankKeyStep=activate";
  window.history.replaceState(null, "", "/en?bankKeyStep=activate");
  vi.stubGlobal("IntersectionObserver", class {
    constructor(private callback: (entries: unknown[]) => void) {}
    observe() { this.callback([{ isIntersecting: true, intersectionRatio: 1 }]); }
    disconnect() {}
  });
  renderCard();

  screen.getByTestId("setup-wizard");
  assert.equal(h.wizard?.requestedStep, "activate");
  assert.deepEqual(h.track.mock.calls, []);
  assert.equal(window.location.search, "");

  // Closed, it opens next time where the person left off, not at the link's step.
  act(() => h.wizard!.onOpenChange(false));
  assert.equal(screen.queryByTestId("setup-wizard"), null);
  assert.deepEqual(h.track.mock.calls, [["in_app_nudge_interacted", { action: "shown", nudge: "waiting_bank_key_card" }]]);
  assert.equal(h.wizard?.requestedStep, null);
});

test.each(["sign_in", "create_application", "activate", "application_id"])(
  "an emailed %s link waits for credentials, opens once and keeps only unrelated filters",
  (step) => {
    h.search = `bankKeyStep=${step}&bankKeyHandoff=email&member=7`;
    const router = openWithRouterHistory(`/en?${h.search}`);
    h.credential = { data: undefined, isSuccess: false };
    const view = renderCard();
    assert.equal(h.track.mock.calls.length, 0);
    h.credential = { data: credential("pending", PENDING), isSuccess: true };
    view.rerender(
      <NextIntlClientProvider locale="en" messages={homeMessages} timeZone="UTC">
        <BankKeyWaitingCard />
      </NextIntlClientProvider>,
    );
    router.restore();
    assert.equal(h.wizard?.requestedStep, step);
    assert.equal(router.searchParams().toString(), "member=7");
    act(() => h.wizard!.onOpenChange(false));
    assert.deepEqual(h.track.mock.calls, [
      ["bank_key_setup_link_opened", { step }],
    ]);
  },
);

test.each(["unknown", "done", "viewer"])("does not start or count an unusable email handoff (%s)", (reason) => {
  h.viewer = reason === "viewer";
  h.search = `bankKeyStep=${h.viewer ? "activate" : reason}&bankKeyHandoff=email`;
  window.history.replaceState(null, "", `/en?${h.search}`);
  renderCard();
  assert.equal(screen.queryByTestId("setup-wizard"), null);
  assert.equal(h.track.mock.calls.length, 0);
  assert.equal(window.location.search, "");
});

test("a used ?bankKeyStep= link does not come back with the next filter", () => {
  h.credential = { data: credential("pending", PENDING), isSuccess: true };
  h.search = "bankKeyStep=activate&member=7";
  const router = openWithRouterHistory(`/en?${h.search}`);
  renderCard();
  router.restore();

  screen.getByTestId("setup-wizard");
  assert.equal(router.searchParams().toString(), "member=7");
});

test("the nudge's ?bankKeyStep=resume opens the setup where the person left off", () => {
  h.credential = { data: credential("pending", PENDING), isSuccess: true };
  h.search = "bankKeyStep=resume";
  renderCard();

  screen.getByTestId("setup-wizard");
  assert.equal(h.wizard?.requestedStep, null);
});

test("the setup stays mounted after closing without a waiting key, so it can hand over to another way in", () => {
  h.credential = { data: null as never, isSuccess: true };
  h.search = "bankKeyStep=resume";
  renderCard();
  const opened = h.wizard;
  h.wizard = null;
  act(() => opened!.onOpenChange(false));

  assert.ok(h.wizard);
});

test("the link waits for the key to be known, and does nothing once the key is active", () => {
  h.search = "bankKeyStep=activate";
  h.credential = { data: undefined, isSuccess: false };
  const view = renderCard();
  assert.equal(screen.queryByTestId("setup-wizard"), null);

  h.credential = { data: credential("active", null), isSuccess: true };
  view.rerender(
    <NextIntlClientProvider locale="en" messages={homeMessages} timeZone="UTC">
      <BankKeyWaitingCard />
    </NextIntlClientProvider>,
  );
  assert.equal(screen.queryByTestId("setup-wizard"), null);
});
