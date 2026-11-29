import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { NextIntlClientProvider } from "next-intl";
import { renderToString } from "react-dom/server";
import { afterEach, test, vi } from "vitest";

import enUnsubscribe from "../../../../messages/en/unsubscribe.json";

const calls = vi.hoisted(() => ({ api: [] as string[] }));

vi.mock("next-intl/server", () => ({
  getTranslations: async () => (key: string) => key,
  setRequestLocale: () => {},
}));
vi.mock("@/lib/utils/metadata", () => ({ createMetadata: async () => ({}) }));
vi.mock("@/components/layout/Logo", () => ({ default: () => null }));
vi.mock("@/components/ui/Link", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));
vi.mock("@/lib/api/api", () => ({
  default: {
    get: (url: string) => {
      calls.api.push(`GET ${url}`);
      return new Promise(() => {});
    },
    post: (url: string) => {
      calls.api.push(`POST ${url}`);
      return new Promise(() => {});
    },
  },
}));

import UnsubscribePage from "./page";

afterEach(() => {
  calls.api = [];
  vi.unstubAllGlobals();
});

/**
 * The page as the web server renders it: the page function, then its markup. Effects do not run
 * on the server, so any API call seen here would be the web server's own.
 */
async function serverRender(token?: string) {
  const fetchSpy = vi.fn(() => Promise.reject(new Error("no network in this test")));
  vi.stubGlobal("fetch", fetchSpy);
  const page = await UnsubscribePage({
    params: Promise.resolve({ locale: "en" }),
    searchParams: Promise.resolve(token === undefined ? {} : { token }),
  });
  const html = renderToString(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={enUnsubscribe}>
        {page}
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  return { fetchSpy, html };
}

test("the server render makes no API call: the visitor's browser reads the link", async () => {
  const { fetchSpy, html } = await serverRender("tok.sig");

  assert.equal(fetchSpy.mock.calls.length, 0);
  assert.deepEqual(calls.api, []);
  assert.ok(html.includes(enUnsubscribe.unsubscribe.checking));
});

test("a page opened without a token explains the link at once, still without an API call", async () => {
  const { fetchSpy, html } = await serverRender();

  assert.equal(fetchSpy.mock.calls.length, 0);
  assert.deepEqual(calls.api, []);
  assert.ok(html.includes(enUnsubscribe.unsubscribe.invalid.title));
});
