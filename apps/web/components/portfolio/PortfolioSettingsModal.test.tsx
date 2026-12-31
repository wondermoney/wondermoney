// @vitest-environment jsdom
import assert from "node:assert/strict";

import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { toast } from "sonner";
import { afterEach, beforeAll, test, vi } from "vitest";

import type { Portfolio } from "@/lib/api/portfolio/usePortfolio";
import useUpdatePortfolio from "@/lib/api/portfolio/useUpdatePortfolio";

import messages from "../../messages/en/common.json";
import PortfolioSettingsModal from "./PortfolioSettingsModal";

const mutateAsync = vi.fn().mockResolvedValue(undefined);

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("@/lib/api/account/useAccounts", () => ({
  default: () => ({ data: { accounts: [] } }),
}));
vi.mock("@/lib/api/portfolio/useUpdatePortfolio", () => ({ default: vi.fn() }));
vi.mock("@/components/ui/dialog-responsive", () => ({
  DrawerDialog: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
}));

beforeAll(() => {
  // The switch measures itself.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

afterEach(() => {
  cleanup();
  mutateAsync.mockClear();
});

const portfolio: Portfolio = {
  balance: 0,
  costBasisMethod: "FIFO",
  currencyKey: { code: "EUR" },
  name: "Shares",
  portfolioKey: 7,
};

function renderModal(
  shown: Portfolio = portfolio,
  onDelete?: () => Promise<void>,
  closeModal = vi.fn(),
) {
  vi.mocked(useUpdatePortfolio).mockReturnValue({
    isPending: false,
    mutateAsync,
  } as unknown as ReturnType<typeof useUpdatePortfolio>);

  const modal = (current: Portfolio) => (
    <NextIntlClientProvider locale="en" messages={messages}>
      <PortfolioSettingsModal
        closeModal={closeModal}
        isOpen
        portfolio={current}
        onDelete={onDelete}
      />
    </NextIntlClientProvider>
  );
  const view = render(modal(shown));
  return { closeModal, refresh: (current: Portfolio) => view.rerender(modal(current)) };
}

test("keeps an open draft when the same portfolio refreshes", async () => {
  const user = userEvent.setup();
  const { refresh } = renderModal();
  const name = screen.getByRole<HTMLInputElement>("textbox", { name: "Name" });
  await user.clear(name);
  await user.type(name, "My draft");
  refresh({ ...portfolio, balance: 42, description: "Updated from another tab" });
  assert.equal(name.value, "My draft");
  await user.click(screen.getByRole("button", { name: "Save" }));
  assert.deepEqual(mutateAsync.mock.calls[0]?.[0], {
    name: "My draft",
    portfolioId: 7,
  });
});

test("deletes the named portfolio only after confirmation", async () => {
  const user = userEvent.setup();
  const onDelete = vi.fn().mockResolvedValue(undefined);
  renderModal(portfolio, onDelete);

  await user.click(screen.getByRole("button", { name: "Delete portfolio" }));
  const confirmation = screen.getByRole("alertdialog", {
    name: "Delete Shares?",
  });
  assert.equal(onDelete.mock.calls.length, 0);
  await user.click(
    within(confirmation).getByRole("button", { name: "Cancel" }),
  );
  assert.equal(onDelete.mock.calls.length, 0);

  await user.click(screen.getByRole("button", { name: "Delete portfolio" }));
  await user.click(
    within(screen.getByRole("alertdialog")).getByRole("button", {
      name: "Delete portfolio",
    }),
  );
  await waitFor(() => assert.equal(onDelete.mock.calls.length, 1));
});

test("saves a changed cost basis method", async () => {
  const user = userEvent.setup();
  renderModal();

  assert.ok(screen.getByText("FIFO (oldest lots first)"));
  await user.click(screen.getByLabelText(/Average cost/));
  await user.click(screen.getByRole("button", { name: "Save" }));

  await waitFor(() => assert.equal(mutateAsync.mock.calls.length, 1));
  assert.deepEqual(mutateAsync.mock.calls[0]?.[0], {
    costBasisMethod: "AVERAGE",
    portfolioId: 7,
  });
  await waitFor(() =>
    assert.equal(vi.mocked(toast.success).mock.lastCall?.[0], "Changes saved"),
  );
});

test("saves a trimmed benchmark and allows clearing it to the default", async () => {
  const user = userEvent.setup();
  renderModal({ ...portfolio, benchmarkSymbol: "SPY" });
  const benchmark = screen.getByLabelText("Benchmark ticker");
  await user.clear(benchmark);
  await user.type(benchmark, "  QQQ  ");
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() =>
    assert.equal(mutateAsync.mock.calls[0]?.[0]?.benchmarkSymbol, "QQQ"),
  );

  await user.clear(benchmark);
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() =>
    assert.equal(mutateAsync.mock.calls[1]?.[0]?.benchmarkSymbol, null),
  );
});

test("closes unchanged settings without a write", async () => {
  const user = userEvent.setup();
  const { closeModal } = renderModal();

  await user.click(screen.getByRole("button", { name: "Save" }));

  assert.equal(mutateAsync.mock.calls.length, 0);
  assert.equal(closeModal.mock.calls.length, 1);
});

test("switches the portfolio out of the aggregate dashboard", async () => {
  const user = userEvent.setup();
  renderModal();

  const toggle = screen.getByRole("switch", {
    name: "Exclude from aggregate dashboard",
  });
  assert.equal(toggle.getAttribute("aria-checked"), "false");
  await user.click(toggle);
  await user.click(screen.getByRole("button", { name: "Save" }));

  await waitFor(() => assert.equal(mutateAsync.mock.calls.length, 1));
  assert.equal(mutateAsync.mock.calls[0]?.[0]?.excluded, true);
});

test("shows an excluded portfolio as excluded and sends the switch only when changed", async () => {
  const user = userEvent.setup();
  renderModal({ ...portfolio, excluded: true });

  const toggle = screen.getByRole("switch", {
    name: "Exclude from aggregate dashboard",
  });
  assert.equal(toggle.getAttribute("aria-checked"), "true");
  await user.type(screen.getByLabelText("Description"), "Long-term investments");
  await user.click(screen.getByRole("button", { name: "Save" }));

  await waitFor(() => assert.equal(mutateAsync.mock.calls.length, 1));
  assert.equal(
    Object.hasOwn(mutateAsync.mock.calls[0]?.[0] ?? {}, "excluded"),
    false,
  );
});
