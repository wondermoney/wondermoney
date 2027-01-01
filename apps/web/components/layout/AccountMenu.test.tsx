// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { afterEach, test, vi } from "vitest";

import { getDocsLink } from "@/lib/docs-links";

import messages from "../../messages/en/common.json";
import AccountMenu from "./AccountMenu";

const state = vi.hoisted(() => ({
  profile: undefined as
    | undefined
    | { firstName: string; lastName: null | string },
  sessionName: "Ana Sousa" as string,
}));
vi.mock("@/lib/api/user/useProfile", () => ({
  default: () => ({ data: state.profile }),
}));
vi.mock("@/lib/auth/user-context", () => ({
  useUser: () => ({
    id: "1",
    email: "ana@example.test",
    name: state.sessionName,
  }),
}));
vi.mock("@/lib/auth/useSignOut", () => ({ useSignOut: () => vi.fn() }));
vi.mock("@/components/ui/Link", () => ({
  Link: ({ href, children }: { href: string; children: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock("./Feedback", () => ({ default: () => null }));
vi.mock("./VersionInfo", () => ({ default: () => null }));

afterEach(() => {
  cleanup();
  state.profile = undefined;
  state.sessionName = "Ana Sousa";
});

const renderMenu = () =>
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <AccountMenu placement="sidebar" />
    </NextIntlClientProvider>,
  );

test("names the person as their profile does, so a change in Settings shows without signing in again", () => {
  state.profile = { firstName: "Maria", lastName: "Reis" };
  renderMenu();

  assert.ok(screen.getByText("Maria Reis"));
  assert.ok(screen.getByText("MR"));
  assert.equal(screen.queryByText("Ana Sousa"), null);
});

test("falls back to the session's name until the profile has loaded, then to the email", () => {
  renderMenu();
  assert.ok(screen.getByText("Ana Sousa"));
  cleanup();

  state.sessionName = "";
  state.profile = { firstName: "", lastName: null };
  renderMenu();
  assert.ok(screen.getByText("ana"));
});

test("a name longer than the profile kept at sign-up shows in full until it is edited", () => {
  // Sign-up stores the first two words of the name only.
  state.sessionName = "João Pedro Silva";
  state.profile = { firstName: "João", lastName: "Pedro" };
  renderMenu();
  assert.ok(screen.getByText("João Pedro Silva"));
  cleanup();

  state.profile = { firstName: "João", lastName: "Silva" };
  renderMenu();
  assert.ok(screen.getByText("João Silva"));
  assert.equal(screen.queryByText("João Pedro Silva"), null);
});

test("What's new opens the release pages in the docs", () => {
  renderMenu();
  fireEvent.click(screen.getByRole("button"));
  assert.equal(
    screen.getByRole("link", { name: messages["whats-new"] }).getAttribute("href"),
    getDocsLink("whatsNew", "en"),
  );
});
