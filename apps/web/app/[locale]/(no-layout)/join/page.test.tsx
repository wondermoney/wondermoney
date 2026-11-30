import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { NextIntlClientProvider } from "next-intl";
import { renderToString } from "react-dom/server";
import { afterEach, test, vi } from "vitest";

import enHousehold from "../../../../messages/en/household.json";

const state = vi.hoisted(() => ({
  api: [] as string[],
  session: null as null | { user: { email: string } },
}));

vi.mock("@/lib/auth/server-auth", () => ({
  getServerSession: async () => state.session,
}));
vi.mock("@/lib/instance-name.server", () => ({
  getInstanceName: async () => "WonderMoney",
}));
vi.mock("@/components/layout/Logo", () => ({ default: () => null }));
vi.mock("@/components/ui/Link", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));
vi.mock("@/components/auth/SignupForm", () => ({ default: () => null }));
vi.mock("@/components/auth/ReCaptchaProvider", () => ({
  ReCaptchaProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/lib/api/api", () => ({
  default: {
    get: (url: string) => {
      state.api.push(`GET ${url}`);
      return new Promise(() => {});
    },
    post: (url: string) => {
      state.api.push(`POST ${url}`);
      return new Promise(() => {});
    },
  },
}));

import JoinPage from "./page";

afterEach(() => {
  state.api = [];
  state.session = null;
  vi.unstubAllGlobals();
});

/**
 * The page as the web server renders it: the page function, then its markup. Effects do not run
 * on the server, so an invite lookup seen here would be the web server's own, on the one budget
 * every invitee would then share.
 */
async function serverRender(token?: string) {
  const fetchSpy = vi.fn(() => Promise.reject(new Error("no network in this test")));
  vi.stubGlobal("fetch", fetchSpy);
  const page = await JoinPage({
    params: Promise.resolve({ locale: "en" }),
    searchParams: Promise.resolve(token === undefined ? {} : { token }),
  });
  const html = renderToString(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={enHousehold}>
        {page}
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  return { fetchSpy, html };
}

test("the server render does not look up the invite: the invitee's browser does", async () => {
  for (const session of [null, { user: { email: "partner@example.test" } }]) {
    state.session = session;
    const { fetchSpy, html } = await serverRender("invite-token");

    assert.equal(fetchSpy.mock.calls.length, 0);
    assert.deepEqual(state.api, []);
    assert.ok(html.includes(enHousehold.household.join.checking));
  }
});

test("a page opened without a token says the link is not valid, still without a lookup", async () => {
  const { fetchSpy, html } = await serverRender();

  assert.equal(fetchSpy.mock.calls.length, 0);
  assert.deepEqual(state.api, []);
  assert.ok(html.includes(enHousehold.household.join.invalidTitle.replace("'", "&#x27;")));
});
