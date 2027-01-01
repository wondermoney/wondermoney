// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeAll, expect, test, vi } from "vitest";

import api from "@/lib/api/api";

import common from "../../messages/en/common.json";
import AccountAddOfflineModal from "./AccountCreateOfflineModal";

vi.mock("@/lib/utils/useMediaQuery", () => ({ useMediaQuery: () => true }));
vi.mock("@/lib/api/configs/useConfigs", () => ({
  default: () => ({
    data: {
      currencies: [
        { currencyKey: 151, code: "EUR", description: "Euro" },
        { currencyKey: 152, code: "USD", description: "US Dollar" },
      ],
      financialInstitutions: [
        { accountFinancialInstitutionKey: 1, displayName: "Test bank" },
      ],
    },
  }),
}));
vi.mock("@/lib/api/account/useAccountTypes", async (original) => ({
  ...(await original<object>()),
  default: () => ({ data: { accountTypes: [] } }),
}));

beforeAll(() => {
  // jsdom lacks the layout APIs that Radix Popper and cmdk call.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Element.prototype.scrollIntoView ??= () => {};
});

afterEach(cleanup);

test.each([
  ["currency", 1],
  ["financial institution", 0],
])(
  "a click outside the open %s list keeps the form and what was typed",
  async (_, position) => {
    const closeModal = vi.fn();
    render(
      <NextIntlClientProvider locale="en" messages={common}>
        <QueryClientProvider client={new QueryClient()}>
          <AccountAddOfflineModal isOpen closeModal={closeModal} />
        </QueryClientProvider>
      </NextIntlClientProvider>,
    );
    const name = screen.getByPlaceholderText<HTMLInputElement>(
      common["account-name-placeholder"],
    );
    fireEvent.change(name, { target: { value: "Holiday savings" } });
    const list = screen
      .getAllByRole("combobox")
      .filter((element) => element.getAttribute("aria-haspopup") === "dialog")[
      position
    ];
    fireEvent.click(list);
    await waitFor(() => expect(list.dataset.state).toBe("open"));
    // Radix starts listening for outside clicks a tick after the list opens.
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));

    fireEvent.pointerDown(document.body);
    fireEvent.click(document.body);

    await waitFor(() => expect(list.dataset.state).toBe("closed"));
    expect(closeModal).not.toHaveBeenCalled();
    expect(name.value).toBe("Holiday savings");
  },
);

test("saved without an answer, then saved again, it still hands over the new account", async () => {
  const everyday = { accountKey: 1 };
  const savings = { accountKey: 2 };
  const after = { accounts: [everyday, savings] };
  const client = new QueryClient();
  client.setQueryDefaults(["accounts"], { queryFn: () => after });
  client.setQueryData(["accounts"], { accounts: [everyday] });
  const post = vi
    .spyOn(api, "post")
    .mockImplementationOnce(async () => {
      // Saved, and the list is read again before the next press.
      client.setQueryData(["accounts"], after);
      throw new Error("Network Error");
    })
    .mockResolvedValue({ data: {} });
  const onSuccess = vi.fn();
  render(
    <NextIntlClientProvider locale="en" messages={common}>
      <QueryClientProvider client={client}>
        <AccountAddOfflineModal
          isOpen
          closeModal={() => {}}
          onSuccess={onSuccess}
        />
      </QueryClientProvider>
    </NextIntlClientProvider>,
  );
  fireEvent.change(screen.getByLabelText(/^Name/), {
    target: { value: "Savings" },
  });
  fireEvent.change(document.querySelector('input[name="currentBalance"]')!, {
    target: { value: "100" },
  });
  const save = screen.getByRole<HTMLButtonElement>("button", {
    name: common["add-account"],
  });
  fireEvent.click(save);
  await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(save.disabled).toBe(false));
  fireEvent.click(save);
  await waitFor(() => expect(onSuccess).toHaveBeenCalledWith(savings));
  expect(post).toHaveBeenCalledTimes(2);
  post.mockRestore();
});
