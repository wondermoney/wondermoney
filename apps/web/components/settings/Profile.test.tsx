// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, test, vi } from "vitest";

import messages from "../../messages/en/common.json";
import Profile from "./Profile";

const state = vi.hoisted(() => ({
  email: "old@example.test",
  firstName: "Ana",
  lastName: "Sousa" as string | null,
  loadFailed: false,
  patch: vi.fn(),
  toastError: vi.fn(),
}));
vi.mock("@/lib/auth/user-context", () => ({
  useUser: () => ({ id: "profile" }),
}));
vi.mock("@/lib/api/api", () => ({
  default: {
    get: (url: string) => {
      assert.equal(url, "/v1/user/profile");
      return state.loadFailed
        ? Promise.reject(new Error("offline"))
        : Promise.resolve({
            data: {
              emailAddress: state.email,
              firstName: state.firstName,
              lastName: state.lastName,
            },
          });
    },
    patch: state.patch,
  },
}));
vi.mock("sonner", () => ({
  toast: { error: state.toastError, success: vi.fn() },
}));

let client: QueryClient;
beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});
afterEach(() => {
  cleanup();
  state.email = "old@example.test";
  state.firstName = "Ana";
  state.lastName = "Sousa";
  state.loadFailed = false;
  state.patch.mockReset();
  state.toastError.mockReset();
});

const renderPage = () =>
  render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <Profile />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
const findField = (name: string) =>
  screen.findByRole<HTMLInputElement>("textbox", { name });
const field = (name: string) =>
  screen.getByRole<HTMLInputElement>("textbox", { name });
const save = () =>
  screen.getByRole<HTMLButtonElement>("button", { name: "Save" });

test("shows the latest email after the profile query refreshes", async () => {
  renderPage();
  const email = await findField("Email address");
  assert.equal(email.value, "old@example.test");
  state.email = "new@example.test";
  await client.invalidateQueries();
  await waitFor(() => assert.equal(email.value, "new@example.test"));
});

test("offers to retry the profile read when the email could not be loaded", async () => {
  state.loadFailed = true;
  renderPage();

  const retry = await screen.findByRole("button", {
    name: messages["try-again"],
  });
  assert.equal(screen.queryByRole("textbox"), null);
  state.loadFailed = false;
  await userEvent.click(retry);
  assert.equal((await findField("Email address")).value, state.email);
});

test("saves only the name that changed, trimmed, and marks everything that shows it out of date", async () => {
  // Lists, reports and the household all carry the name: none may keep the old one.
  client.setQueryData(["accounts"], { accounts: [] });
  state.patch.mockImplementation(async () => {
    state.firstName = "Ana Maria";
  });
  renderPage();
  await findField("First name");
  assert.equal(save().disabled, true);

  await userEvent.clear(field("First name"));
  await userEvent.type(field("First name"), " Ana Maria ");
  await userEvent.click(save());

  await waitFor(() =>
    assert.deepEqual(state.patch.mock.calls, [
      ["/v1/user/profile", { firstName: "Ana Maria" }],
    ]),
  );
  await waitFor(() => assert.equal(field("First name").value, "Ana Maria"));
  assert.equal(client.getQueryState(["accounts"])?.isInvalidated, true);
  assert.equal(save().disabled, true);
});

test("clearing a saved last name sends null without a warning", async () => {
  state.patch.mockImplementation(async () => {
    state.lastName = null;
  });
  renderPage();
  await findField("Last name");

  await userEvent.clear(field("Last name"));
  assert.equal(screen.queryAllByRole("status").length, 0);
  assert.equal(save().disabled, false);
  await userEvent.click(save());

  await waitFor(() =>
    assert.deepEqual(state.patch.mock.calls, [
      ["/v1/user/profile", { lastName: null }],
    ]),
  );
  await waitFor(() => assert.equal(save().disabled, true));
  assert.equal(field("Last name").value, "");
});

test("requires a first name even when the last name changes", async () => {
  renderPage();
  await findField("First name");
  await userEvent.clear(field("First name"));
  await userEvent.type(field("Last name"), " Reis");
  assert.equal(
    screen.getByRole("alert").textContent,
    "Enter your first name to save.",
  );
  assert.equal(field("First name").getAttribute("aria-invalid"), "true");
  assert.equal(save().disabled, true);
});

test("a refused save keeps what was typed and says so", async () => {
  state.patch.mockRejectedValue(new Error("offline"));
  renderPage();
  await findField("First name");

  await userEvent.type(field("Last name"), " Reis");
  await userEvent.click(save());

  await waitFor(() =>
    assert.deepEqual(state.toastError.mock.calls, [[messages["server-error"]]]),
  );
  assert.equal(field("Last name").value, "Sousa Reis");
});

test("someone with no last name is told nothing about leaving it empty", async () => {
  state.lastName = null;
  renderPage();
  await findField("Last name");
  await userEvent.type(field("Last name"), "R");
  await userEvent.clear(field("Last name"));

  assert.equal(screen.queryAllByRole("status").length, 0);
  assert.equal(save().disabled, true);
});
