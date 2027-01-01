// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { afterEach, beforeAll, test, vi } from "vitest";

import MorePage from "@/app/[locale]/(full-layout)/more/page";
import {
  instanceFeatures,
  queryClientWithInstance,
} from "@/lib/api/instance/instance-fixture";
import { getDocsLink } from "@/lib/docs-links";

import enCommon from "../../messages/en/common.json";
import enNavigation from "../../messages/en/navigation.json";

vi.mock("@/i18n/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
  Link: ({
    href,
    children,
    ...props
  }: {
    href: string;
    children: ReactNode;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));
vi.mock("posthog-js/react", () => ({
  usePostHog: () => ({ reset: () => {} }),
}));
vi.mock("@/lib/api/preview-features/usePreviewFeatures", () => ({
  usePreviewFeatures: () => false,
}));
vi.mock("@/lib/auth/client", () => ({
  authClient: { signOut: async () => {} },
}));
// An ordinary account: not on any staff domain, email unconfirmed.
vi.mock("@/lib/auth/user-context", () => ({
  useUser: () => ({
    id: "u1",
    email: "person@example.com",
    email_confirmed_at: null,
  }),
}));

beforeAll(() => {
  window.matchMedia ??= ((query: string) => ({
    matches: true,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});
afterEach(cleanup);

const nav = enNavigation.navigation;

function renderPage(features = instanceFeatures()) {
  const { container } = render(
    <QueryClientProvider client={queryClientWithInstance(features)}>
      <NextIntlClientProvider
        locale="en"
        messages={{ ...enCommon, ...enNavigation }}
      >
        <MorePage />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  screen.getByRole("heading", { name: enCommon.more, level: 1 });
  return container;
}

test("an ordinary account sees Loans, Assets, Goals, Financial Markets and Bills & subscriptions", () => {
  const page = renderPage();

  for (const [name, href] of [
    [nav.loans, "/loans"],
    [nav.assets, "/assets"],
    [nav.goals, "/goals"],
    [nav["financial-markets"], "/financial-markets"],
    [nav["bills-subscriptions"], "/accounts/recurring"],
  ]) {
    assert.equal(
      within(page).getByRole("link", { name }).getAttribute("href"),
      href,
    );
  }
});

test("What's new opens the release pages in the docs", () => {
  assert.equal(
    within(renderPage())
      .getByRole("link", { name: new RegExp(`^${enCommon["whats-new"]}`) })
      .getAttribute("href"),
    getDocsLink("whatsNew", "en"),
  );
});

test("a server without market data drops Financial Markets from More", () => {
  const page = renderPage(instanceFeatures({ marketData: false }));

  assert.equal(
    within(page).queryByRole("link", { name: nav["financial-markets"] }),
    null,
  );
  within(page).getByRole("link", { name: nav.loans });
});
