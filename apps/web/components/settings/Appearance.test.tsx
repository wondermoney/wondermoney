// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test, vi } from "vitest";

import { readPrivacyMode } from "@/lib/privacy/privacy-mode-store";
import { setStoredPrivacyMode } from "@/lib/privacy/privacy-test-utils";

import enCommon from "../../messages/en/common.json";
import enNavigation from "../../messages/en/navigation.json";
import Appearance from "./Appearance";

vi.mock("@/i18n/navigation", () => ({
  usePathname: () => "/settings",
  useRouter: () => ({ replace: vi.fn() }),
}));
vi.mock("@/lib/auth/user-context", () => ({ useUser: () => null }));
vi.mock("./PreviewFeatures", () => ({ default: () => null }));

afterEach(() => {
  cleanup();
  setStoredPrivacyMode(false);
});

test("Hide amounts reflects the saved choice and updates it immediately", async () => {
  setStoredPrivacyMode(true);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider
        locale="en"
        messages={{ ...enCommon, ...enNavigation }}
      >
        <Appearance />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );

  const toggle = screen.getByRole("switch", { name: "Hide amounts" });
  assert.equal(toggle.getAttribute("aria-checked"), "true");
  await userEvent.click(toggle);
  assert.equal(readPrivacyMode(), false);
  assert.equal(toggle.getAttribute("aria-checked"), "false");
  await userEvent.click(screen.getByText("Hide amounts"));
  assert.equal(readPrivacyMode(), true);
});
