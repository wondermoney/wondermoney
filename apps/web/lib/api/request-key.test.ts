import assert from "node:assert/strict";

import { afterEach, beforeEach, test, vi } from "vitest";

import { isAnswerLost } from "./errors";
import {
  type KeyedRequestConfig,
  newRequestKey,
  sendWithRequestKey,
} from "./request-key";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const answered = (status: number, code?: string) =>
  Object.assign(new Error(`status ${status}`), {
    response: { data: { code }, status },
  });
const inProgress = answered(409, "request_key_in_progress");

const fakeApi = () =>
  vi.fn<(keyed: KeyedRequestConfig) => Promise<string>>();

/** What the send ends with, its waits skipped. */
async function outcomeOf(send: ReturnType<typeof fakeApi>) {
  const outcome = sendWithRequestKey("one-save-0000-0001", send).catch(
    (error: unknown) => error,
  );
  await vi.runAllTimersAsync();
  assert.ok(
    send.mock.calls.every(
      ([{ headers }]) => headers["Idempotency-Key"] === "one-save-0000-0001",
    ),
  );
  return outcome;
}

test("makes a key the API takes, another one each time, without a secure context", () => {
  vi.stubGlobal("crypto", {
    getRandomValues: crypto.getRandomValues.bind(crypto),
  });
  const keys = [newRequestKey(), newRequestKey()];
  vi.unstubAllGlobals();
  for (const key of keys) assert.match(key, /^[\w-]{16,100}$/);
  assert.notEqual(keys[0], keys[1]);
});

test("sends the same key again while the first request is still being worked on", async () => {
  const send = fakeApi()
    .mockRejectedValueOnce(inProgress)
    .mockRejectedValueOnce(inProgress)
    .mockResolvedValue("saved");
  assert.equal(await outcomeOf(send), "saved");
  assert.equal(send.mock.calls.length, 3);
});

test("gives up after a few tries, as a lost answer", async () => {
  const send = fakeApi().mockRejectedValue(inProgress);
  const error = await outcomeOf(send);
  assert.equal(error, inProgress);
  assert.equal(isAnswerLost(error), true);
  assert.equal(send.mock.calls.length, 4);
});

test("a try refused meanwhile does not say that the first one was not saved", async () => {
  const send = fakeApi()
    .mockRejectedValueOnce(inProgress)
    .mockRejectedValue(answered(429));
  assert.equal(await outcomeOf(send), inProgress);
  assert.equal(send.mock.calls.length, 2);
});

test("sends any other failure on at once", async () => {
  for (const error of [new Error("Network Error"), answered(400), answered(503)]) {
    const send = fakeApi().mockRejectedValue(error);
    assert.equal(await outcomeOf(send), error);
    assert.equal(send.mock.calls.length, 1);
  }
});
