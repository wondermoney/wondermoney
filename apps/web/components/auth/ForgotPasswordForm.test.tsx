// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test, vi } from "vitest";

import enMessages from "../../messages/en/common.json";
import ForgotPasswordForm from "./ForgotPasswordForm";

const { fetchMock, toast } = vi.hoisted(() => {
  const fetchMock = vi.fn();
  // Better Auth captures fetch when the client module loads.
  vi.stubGlobal("fetch", fetchMock);
  return { fetchMock, toast: { error: vi.fn(), success: vi.fn() } };
});

vi.mock("sonner", () => ({ toast }));
vi.mock("next/navigation", () => ({
  useParams: () => ({ locale: "en" }),
  useSearchParams: () => new URLSearchParams(),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test("a failed reset-link request shows an error and lets the user retry", async () => {
  fetchMock
    .mockRejectedValueOnce(new TypeError("NetworkError when attempting to fetch resource."))
    .mockResolvedValueOnce(Response.json({ status: true }));
  render(
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <ForgotPasswordForm />
    </NextIntlClientProvider>,
  );

  const submit = screen.getByRole<HTMLButtonElement>("button", { name: enMessages["reset-password"] });
  fireEvent.change(screen.getByRole("textbox", { name: enMessages.email }), {
    target: { value: "reader@example.test" },
  });
  fireEvent.click(submit);

  await waitFor(() => {
    assert.equal(toast.error.mock.calls[0]?.[0], enMessages["toast-reset-pw-error"]);
    assert.equal(submit.disabled, false);
  });

  fireEvent.click(submit);

  await waitFor(() => {
    assert.equal(toast.success.mock.calls[0]?.[0], enMessages["toast-reset-pw-success"]);
  });
});
