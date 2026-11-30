// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test, vi } from "vitest";

import enHousehold from "../../messages/en/household.json";
import { JoinInviteFlow, type JoinInviteFlowProps } from "./JoinInviteFlow";

const invite = {
  email: "partner@example.test",
  expiresAt: "2026-12-07T00:00:00.000Z",
  householdName: "The Silvas",
  inviterName: "Di",
  role: "member",
};

const state = vi.hoisted(() => ({
  gets: [] as string[],
  read: (): Promise<{ data: unknown }> => Promise.reject(new Error("set per test")),
}));

vi.mock("@/lib/api/api", () => ({
  default: {
    get: (url: string) => {
      state.gets.push(url);
      return state.read();
    },
  },
}));
vi.mock("@/components/ui/Link", () => ({
  Link: ({ children, href }: { children: React.ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock("@/components/auth/ReCaptchaProvider", () => ({
  ReCaptchaProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/components/auth/SignupForm", () => ({
  default: ({ inviteToken, lockedEmail }: { inviteToken: string; lockedEmail: string }) => (
    <form aria-label={`sign up ${lockedEmail} with ${inviteToken}`} />
  ),
}));
vi.mock("./JoinInviteConfirm", () => ({
  JoinInviteConfirm: ({ invitedEmail, signedInEmail }: { invitedEmail: string; signedInEmail: null | string }) => (
    <section aria-label={`confirm ${invitedEmail} as ${signedInEmail ?? "unknown"}`} />
  ),
}));

afterEach(() => {
  cleanup();
  state.gets = [];
});

const t = enHousehold.household.join;
const answer = (data: unknown) => () => Promise.resolve({ data });
const failure = (status: number) => () =>
  Promise.reject(Object.assign(new Error(String(status)), { response: { status } }));

function renderFlow(props: Partial<JoinInviteFlowProps> = {}) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={enHousehold}>
        <JoinInviteFlow token="invite-token" locale="en" instanceName="WonderMoney" session={null} {...props} />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

test("the invitee's browser reads the invite once and shows the signup form locked to the invited email", async () => {
  state.read = answer(invite);
  renderFlow();

  screen.getByText(t.checking);
  await screen.findByRole("heading", { name: "Di invited you to their WonderMoney household" });
  screen.getByRole("form", { name: "sign up partner@example.test with invite-token" });
  assert.deepEqual(state.gets, ["/v1/household/invites/validate?token=invite-token"]);
});

test("someone signed in is asked to confirm instead", async () => {
  state.read = answer(invite);
  renderFlow({ session: { email: "partner@example.test" } });

  await screen.findByRole("region", { name: "confirm partner@example.test as partner@example.test" });
});

test("an invite the API refuses reads as invalid, pointing at sign-in or the app", async () => {
  state.read = failure(400);
  renderFlow();

  await screen.findByRole("heading", { name: t.invalidTitle });
  assert.equal(screen.getByRole("link", { name: "Go to WonderMoney" }).getAttribute("href"), "/auth/login");
});

test("a rate limit does not call the invite invalid, and Try again reads it again", async () => {
  const user = userEvent.setup();
  state.read = failure(429);
  renderFlow();

  await screen.findByRole("heading", { name: t.unavailableTitle });
  assert.equal(screen.queryByRole("heading", { name: t.invalidTitle }), null);

  state.read = answer(invite);
  await user.click(screen.getByRole("button", { name: t.retry }));

  await screen.findByRole("form", { name: "sign up partner@example.test with invite-token" });
  assert.equal(state.gets.length, 2);
});
