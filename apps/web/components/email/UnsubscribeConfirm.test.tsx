// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test, vi } from "vitest";

import enUnsubscribe from "../../messages/en/unsubscribe.json";
import ptUnsubscribe from "../../messages/pt/unsubscribe.json";
import { UnsubscribeConfirm, type UnsubscribeConfirmProps } from "./UnsubscribeConfirm";
import { UnsubscribeFlow } from "./UnsubscribeFlow";
import { UnsubscribeLinkProblem } from "./UnsubscribeLinkProblem";

const state = vi.hoisted(() => ({
  gets: [] as string[],
  posts: [] as Array<{ body: string; contentType?: string; url: string }>,
  read: (): Promise<{ data: unknown }> =>
    Promise.resolve({ data: { action: "confirm_email_opt_out", categories: ["BUDGET_ALERTS"], scope: "categories" } }),
  reply: (): Promise<unknown> => Promise.resolve({ status: 204 }),
}));

vi.mock("@/lib/api/api", () => ({
  default: {
    get: (url: string) => {
      state.gets.push(url);
      return state.read();
    },
    post: (url: string, body: URLSearchParams, config?: { headers?: Record<string, string> }) => {
      state.posts.push({ body: body.toString(), contentType: config?.headers?.["Content-Type"], url });
      return state.reply();
    },
  },
}));
vi.mock("@/components/ui/Link", () => ({
  Link: ({
    children,
    href,
  }: {
    children: React.ReactNode;
    href: string | { pathname: string; query: Record<string, string> };
  }) => (
    <a
      href={
        typeof href === "string"
          ? href
          : `${href.pathname}?${new URLSearchParams(href.query).toString()}`
      }
    >
      {children}
    </a>
  ),
}));

afterEach(() => {
  cleanup();
  state.gets = [];
  state.posts = [];
  state.read = () =>
    Promise.resolve({ data: { action: "confirm_email_opt_out", categories: ["BUDGET_ALERTS"], scope: "categories" } });
  state.reply = () => Promise.resolve({ status: 204 });
});

const en = enUnsubscribe.unsubscribe;

function renderWith(
  ui: React.ReactNode,
  { locale = "en", messages = enUnsubscribe }: { locale?: string; messages?: object } = {},
) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { mutations: { retry: false } } })}>
      <NextIntlClientProvider locale={locale} messages={messages}>
        {ui}
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

const renderConfirm = (props: Partial<UnsubscribeConfirmProps> = {}, options?: Parameters<typeof renderWith>[1]) =>
  renderWith(
    <UnsubscribeConfirm
      token="tok.sig"
      scope={{ categories: ["BUDGET_ALERTS"], scope: "categories" }}
      {...props}
    />,
    options,
  );

const refusal = () => Promise.reject(Object.assign(new Error("400"), { response: { status: 400 } }));

test("opening the page names the kind and sends nothing; one press sends the one-click POST", async () => {
  const user = userEvent.setup();
  renderConfirm();

  screen.getByRole("heading", { name: "Unsubscribe from budget alerts?" });
  screen.getByText("You will no longer get budget alerts. Your other emails stay as they are.");
  assert.equal(state.posts.length, 0);

  await user.click(screen.getByRole("button", { name: en.confirm.button }));

  await screen.findByRole("heading", { name: en.done.title });
  screen.getByText("You will no longer get budget alerts.");
  // The RFC 8058 form body, exactly as a mail app sends it.
  assert.deepEqual(state.posts, [
    {
      body: "List-Unsubscribe=One-Click",
      contentType: "application/x-www-form-urlencoded",
      url: "/v1/marketing/email-opt-out?token=tok.sig",
    },
  ]);
  assert.equal(
    screen.getByRole("link", { name: "notification settings" }).getAttribute("href"),
    "/settings?tab=notifications",
  );
});

test("an old link names both kinds it turns off", () => {
  renderConfirm({ scope: { categories: ["BUDGET_ALERTS", "WEEKLY_INSIGHTS"], scope: "categories" } });
  screen.getByRole("heading", { name: "Unsubscribe from budget alerts and weekly insights?" });
});

test("the account-wide link says it turns off every optional email", () => {
  renderConfirm({ scope: { scope: "all" } });
  screen.getByRole("heading", { name: en.confirm.titleAll });
  screen.getByText(en.confirm.bodyAll);
});

test("a link whose kind this app does not know still asks, without naming one", () => {
  renderConfirm({ scope: { categories: [], scope: "categories" } });
  screen.getByRole("heading", { name: en.confirm.titleGeneric });
});

test("the page reads in the email's language", () => {
  renderConfirm(
    { scope: { categories: ["MONTHLY_STORY"], scope: "categories" } },
    { locale: "pt", messages: ptUnsubscribe },
  );
  screen.getByRole("heading", { name: "Deixar de receber a história financeira mensal?" });
  screen.getByRole("button", { name: ptUnsubscribe.unsubscribe.confirm.button });
});

test("a link refused on press (it expired meanwhile) shows the explanation with the settings link", async () => {
  const user = userEvent.setup();
  state.reply = refusal;
  renderConfirm();

  await user.click(screen.getByRole("button", { name: en.confirm.button }));

  await screen.findByRole("heading", { name: en.invalid.title });
  assert.equal(
    screen.getByRole("link", { name: en.invalid.settingsLink }).getAttribute("href"),
    "/settings?tab=notifications",
  );
});

test("a failed press says nothing changed and keeps the button to try again", async () => {
  const user = userEvent.setup();
  state.reply = () => Promise.reject(new Error("Network Error"));
  renderConfirm();

  await user.click(screen.getByRole("button", { name: en.confirm.button }));

  await screen.findByText(en.error.title);
  screen.getByText(en.error.body);
  state.reply = () => Promise.resolve({ status: 204 });
  await user.click(screen.getByRole("button", { name: en.confirm.button }));
  await waitFor(() => screen.getByRole("heading", { name: en.done.title }));
  assert.equal(state.posts.length, 2);
});

test("an expired or invalid link explains itself and links to the notification settings", () => {
  renderWith(<UnsubscribeLinkProblem problem="invalid" />);
  screen.getByRole("heading", { name: en.invalid.title });
  screen.getByText(en.invalid.body);
  assert.equal(
    screen.getByRole("link", { name: en.invalid.settingsLink }).getAttribute("href"),
    "/settings?tab=notifications",
  );
});

test("a link the API could not check offers to try the same link again", () => {
  renderWith(<UnsubscribeLinkProblem problem="unavailable" token="tok.sig" />);
  screen.getByRole("heading", { name: en.unavailable.title });
  assert.equal(
    screen.getByRole("link", { name: en.unavailable.retry }).getAttribute("href"),
    "/unsubscribe?token=tok.sig",
  );
});

test("the browser reads the link once, then asks; nothing is posted until the press", async () => {
  renderWith(<UnsubscribeFlow token="tok.sig" />);

  screen.getByText(en.checking);
  await screen.findByRole("heading", { name: "Unsubscribe from budget alerts?" });
  assert.deepEqual(state.gets, ["/v1/marketing/email-opt-out?token=tok.sig"]);
  assert.equal(state.posts.length, 0);
});

test("a link the API refuses on reading shows the explanation page", async () => {
  state.read = () => Promise.reject(Object.assign(new Error("400"), { response: { status: 400 } }));
  renderWith(<UnsubscribeFlow token="old" />);

  await screen.findByRole("heading", { name: en.invalid.title });
});

test("a rate-limited or failed read offers to try again, without calling the link invalid", async () => {
  state.read = () => Promise.reject(Object.assign(new Error("429"), { response: { status: 429 } }));
  renderWith(<UnsubscribeFlow token="tok.sig" />);

  await screen.findByRole("heading", { name: en.unavailable.title });
});
