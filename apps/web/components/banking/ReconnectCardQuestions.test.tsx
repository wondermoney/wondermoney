// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, test, vi } from "vitest";

import api from "@/lib/api/api";
import type { ReconnectCardQuestion } from "@/lib/api/banking/useReconnectCardQuestions";

import enCommon from "../../messages/en/common.json";
import ReconnectCardQuestions from "./ReconnectCardQuestions";

/*
 * A Reconnect found a card it could not match for sure to one the person already has, and added
 * nothing for it. The prompt asks whether it is the same card as one of the look-alikes, and sends
 * the answer for that question.
 */

const household = vi.hoisted(() => ({ viewer: false }));
vi.mock("@/lib/household/useHouseholdWriteAccess", () => ({
  useHouseholdWriteAccess: () => ({
    viewer: household.viewer,
    canWrite: !household.viewer,
  }),
}));

vi.mock("@/lib/api/api", () => ({
  default: { get: vi.fn(), post: vi.fn() },
}));

const question: ReconnectCardQuestion = {
  connectionId: 7,
  currency: "EUR",
  institutionName: "Banco Exemplo",
  lookAlikes: [
    { accountKey: 11, accountName: "My Visa" },
    { accountKey: 12, accountName: "Visa Classic" },
  ],
  questionId: 42,
  sessionAccountName: "Visa Classic",
};

let questions: ReconnectCardQuestion[] = [];

beforeEach(() => {
  questions = [question];
  vi.mocked(api.get).mockImplementation((url: string) => {
    assert.equal(url, "/v1/banking/reconnect-card-questions");
    return Promise.resolve({ data: { questions } });
  });
  vi.mocked(api.post).mockReset();
  household.viewer = false;
});

afterEach(cleanup);

function renderQuestions() {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <NextIntlClientProvider locale="en" messages={enCommon} timeZone="UTC">
        <ReconnectCardQuestions />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

test("names the card and offers each look-alike as an answer", async () => {
  renderQuestions();

  const text = (await screen.findByRole("status")).textContent ?? "";
  assert.match(text, /Visa Classic/);
  assert.match(text, /Banco Exemplo/);
  assert.ok(screen.getByRole("button", { name: /My Visa/ }));
  assert.ok(screen.getByRole("button", { name: /“Visa Classic”/ }));
});

test("sends the account the person says it is", async () => {
  vi.mocked(api.post).mockResolvedValue({
    data: { accountKey: 11, choice: "same_card" },
  });
  renderQuestions();

  fireEvent.click(await screen.findByRole("button", { name: /My Visa/ }));

  await waitFor(() => assert.equal(vi.mocked(api.post).mock.calls.length, 1));
  assert.deepEqual(vi.mocked(api.post).mock.calls[0], [
    "/v1/banking/reconnect-card-questions/42",
    { choice: "same_card", accountKey: 11 },
  ]);
});

test("can say it is a different card", async () => {
  vi.mocked(api.post).mockResolvedValue({
    data: { accountKey: 13, choice: "different" },
  });
  renderQuestions();

  fireEvent.click(
    await screen.findByRole("button", { name: "Different card" }),
  );

  await waitFor(() => assert.equal(vi.mocked(api.post).mock.calls.length, 1));
  assert.deepEqual(vi.mocked(api.post).mock.calls[0]?.[1], {
    choice: "different",
  });
});

test("says when the account was taken since, so the person can add the card", async () => {
  vi.mocked(api.post).mockRejectedValue({
    response: { data: { code: "reconnect_card_unavailable" } },
  });
  renderQuestions();

  fireEvent.click(await screen.findByRole("button", { name: /My Visa/ }));

  const alert = await screen.findByRole("alert");
  assert.match(alert.textContent ?? "", /new account/);
});

test("offers to add or dismiss the card once no look-alike is left", async () => {
  vi.mocked(api.post).mockResolvedValue({
    data: { accountKey: null, choice: "dismiss" },
  });
  questions = [{ ...question, lookAlikes: [] }];
  renderQuestions();

  assert.ok(await screen.findByRole("button", { name: "Add as new account" }));
  assert.equal(screen.queryByRole("button", { name: /Same card/ }), null);
  fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));

  await waitFor(() => assert.equal(vi.mocked(api.post).mock.calls.length, 1));
  assert.deepEqual(vi.mocked(api.post).mock.calls[0]?.[1], {
    choice: "dismiss",
  });
});

test("does not offer to dismiss while a look-alike is left", async () => {
  renderQuestions();

  await screen.findByRole("status");
  assert.equal(screen.queryByRole("button", { name: "Dismiss" }), null);
});

test("says when the connection ended, so the person reconnects to be asked again", async () => {
  vi.mocked(api.post).mockRejectedValue({
    response: { data: { code: "reconnect_card_connection_ended" } },
  });
  renderQuestions();

  fireEvent.click(
    await screen.findByRole("button", { name: "Different card" }),
  );

  const alert = await screen.findByRole("alert");
  assert.match(alert.textContent ?? "", /asked again/);
});

test("gives a household viewer no choice", async () => {
  household.viewer = true;
  renderQuestions();

  await screen.findByRole("status");
  assert.equal(screen.queryAllByRole("button").length, 0);
});

test("shows nothing with nothing to answer", async () => {
  questions = [];
  const { container } = renderQuestions();

  await waitFor(() =>
    assert.equal(vi.mocked(api.get).mock.calls.length > 0, true),
  );
  assert.equal(container.textContent, "");
});
