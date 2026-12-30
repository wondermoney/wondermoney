// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { VISIT_KEY } from "@wondermoney/shared/return-visit";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, test, vi } from "vitest";

import { rememberJoin } from "@/lib/household/join-guide";

import messages from "../../messages/en/household.json";
import { HouseholdJoinGuide } from "./HouseholdJoinGuide";

const mocks = vi.hoisted(() => ({ get: vi.fn(), replace: vi.fn(), track: vi.fn(), user: vi.fn() }));
vi.mock("@/lib/api/api", () => ({ default: { get: mocks.get } }));
vi.mock("@/lib/auth/user-context", () => ({ useUser: mocks.user }));
vi.mock("@/lib/analytics/track", () => ({ track: mocks.track }));
vi.mock("@/i18n/navigation", () => ({ useRouter: () => ({ replace: mocks.replace }) }));

const scope = "a".repeat(64);
const viewer = { hasAccounts: false, joinScope: scope, role: "viewer" };
const t = messages.household.guide;

function open() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <HouseholdJoinGuide locale="en" userId="signed-in" />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  history.replaceState(null, "", "/en/join?joined=1");
  mocks.user.mockReturnValue({ id: "signed-in" });
  assert.equal(rememberJoin("en", scope), "/en/join?joined=1");
});

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.resetAllMocks();
});

test("a viewer with no accounts can see members, and tracking carries only the permitted choice", async () => {
  mocks.get.mockResolvedValue({ data: viewer });
  open();
  assert.equal(screen.queryByText(t.title), null);
  const action = await screen.findByRole("button", { name: t.members });
  screen.getByText(t.empty);
  assert.equal(screen.getAllByRole("button").length, 2);
  assert.equal(mocks.track.mock.calls.length, 0);
  await userEvent.click(action);
  await waitFor(() => assert.deepEqual(mocks.replace.mock.calls, [["/settings?tab=household"]]));
  assert.deepEqual(mocks.track.mock.calls, [["in_app_nudge_interacted", { action: "clicked", nudge: "household_join" }]]);
  assert.equal(mocks.get.mock.calls.length, 2);
});

test("a changed role and loss of the last account replace the action before it can be followed", async () => {
  mocks.get.mockResolvedValueOnce({ data: { ...viewer, role: "member", hasAccounts: true } }).mockResolvedValue({ data: viewer });
  open();
  await userEvent.click(await screen.findByRole("button", { name: t.accounts }));
  await screen.findByRole("button", { name: t.members });
  assert.equal(mocks.replace.mock.calls.length, 0);
  assert.equal(mocks.track.mock.calls.length, 0);
});

test("skipping consumes the handoff even across a reload", async () => {
  mocks.get.mockResolvedValue({ data: viewer });
  localStorage.setItem(VISIT_KEY, "previous household visit");
  const first = open();
  await screen.findByText(t.title);
  await userEvent.click(screen.getByRole("button", { name: t.skip }));
  assert.equal(localStorage.getItem(VISIT_KEY), null);
  first.unmount();
  open();
  await waitFor(() => assert.equal(mocks.replace.mock.calls.length, 2));
  assert.equal(mocks.get.mock.calls.length, 1);
  assert.equal(screen.queryByText(t.title), null);
  assert.equal(mocks.track.mock.calls.length, 0);
});

for (const [reason, data] of [
  ["removal", null],
  ["a different session or household", { ...viewer, joinScope: "b".repeat(64) }],
  ["an unknown role", { ...viewer, role: "unknown" }],
  ["a failed check", undefined],
] as const) {
  test(`no guide after ${reason}`, async () => {
    if (data === undefined) mocks.get.mockRejectedValue(new Error("offline"));
    else mocks.get.mockResolvedValue({ data });
    open();
    await waitFor(() => assert.deepEqual(mocks.replace.mock.calls, [["/"]]));
    assert.equal(screen.queryByText(t.title), null);
    assert.equal(mocks.track.mock.calls.length, 0);
  });
}
