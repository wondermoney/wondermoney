// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test, vi } from "vitest";

import enMessages from "../../messages/en/common.json";
import BankConnectionUnsyncModal from "./BankConnectionUnsyncModal";

const deps = vi.hoisted(() => ({ delete: vi.fn(), warning: vi.fn() }));
vi.mock("@/lib/api/api", () => ({ default: { delete: deps.delete } }));
vi.mock("sonner", () => ({ toast: { warning: deps.warning } }));
vi.mock("@/components/ui/dialog-responsive", () => ({
  DrawerDialog: ({ children, footer }: { children: React.ReactNode; footer: React.ReactNode }) => (
    <div>
      {children}
      {footer}
    </div>
  ),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

async function unsync(answer: unknown) {
  deps.delete.mockResolvedValue({ data: answer });
  const closeModal = vi.fn();
  render(
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <QueryClientProvider client={new QueryClient()}>
        <BankConnectionUnsyncModal
          isOpen
          closeModal={closeModal}
          requisitionData={{ id: 42, accountNames: ["Current account"] }}
        />
      </QueryClientProvider>
    </NextIntlClientProvider>,
  );
  await userEvent.click(screen.getByRole("button", { name: enMessages.unsync }));
  await waitFor(() => assert.equal(closeModal.mock.calls.length, 1));
}

test("says the consent may still be open when only the person can end it", async () => {
  await unsync({ consentMayRemainOpen: true });
  assert.deepEqual(deps.delete.mock.calls[0], [
    "/v1/banking/requisition/42",
    { params: { reportConsent: "true" } },
  ]);
  assert.equal(deps.warning.mock.calls[0][0], enMessages["account-unsync-consent-title"]);
});

test("says nothing more when the consent ended, or the server doesn't report it", async () => {
  await unsync({ consentMayRemainOpen: false });
  cleanup();
  await unsync("OK");
  assert.equal(deps.warning.mock.calls.length, 0);
});
