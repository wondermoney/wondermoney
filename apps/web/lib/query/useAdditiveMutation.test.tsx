// @vitest-environment jsdom
import assert from "node:assert/strict";

import {
  onlineManager,
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, test, vi } from "vitest";

import { SaveUnconfirmedError } from "@/lib/api/errors";

import { useAdditiveMutation } from "./useAdditiveMutation";

const listKey = ["things"];

afterEach(() => {
  onlineManager.setOnline(true);
  cleanup();
});

const networkError = () => new Error("Network Error");
const answered = (status: number, code?: string) =>
  Object.assign(new Error(`status ${status}`), {
    response: { data: { code }, status },
  });

/** The hook beside the list it adds to, both against fakes of the API. */
function setup() {
  const send = vi.fn<(name: string) => Promise<string>>();
  const readList = vi.fn<() => Promise<string[]>>().mockResolvedValue([]);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(
    () => {
      useQuery({ queryKey: listKey, queryFn: readList });
      return useAdditiveMutation({ lists: [listKey], mutationFn: send });
    },
    { wrapper },
  );
  const save = async (name = "rent") => {
    let outcome: unknown;
    await act(async () => {
      outcome = await result.current
        .mutateAsync(name)
        .catch((error: unknown) => error);
    });
    return outcome;
  };
  return { client, readList, result, save, send };
}

const listIsRead = (client: QueryClient) =>
  waitFor(() => {
    const state = client.getQueryState(listKey);
    assert.equal(state?.fetchStatus, "idle");
    assert.equal(state?.isInvalidated, false);
  });

for (const [name, lost] of [
  ["a dropped connection", networkError()],
  ["a proxy's 502", answered(502)],
  ["a proxy's 504", answered(504)],
  ["a server error", answered(500, "internal_error")],
] as const) {
  test(`after ${name} the save is unconfirmed, the list is read again, and only then it saves`, async () => {
    const { client, readList, save, send } = setup();
    await listIsRead(client);
    send.mockRejectedValueOnce(lost).mockResolvedValue("saved");

    const error = await save();
    assert.ok(error instanceof SaveUnconfirmedError);
    assert.equal(error.cause, lost);
    await waitFor(() => assert.equal(readList.mock.calls.length, 2));
    await listIsRead(client);

    assert.equal(await save(), "saved");
    assert.equal(send.mock.calls.length, 2);
  });
}

test("while the list cannot be read, saving again reads it instead of sending", async () => {
  const { client, readList, save, send } = setup();
  await listIsRead(client);
  send.mockRejectedValueOnce(networkError()).mockResolvedValue("saved");
  readList.mockRejectedValue(networkError());

  await save();
  assert.ok((await save()) instanceof SaveUnconfirmedError);
  assert.equal(send.mock.calls.length, 1);

  // The list is back. This press shows it, and the next one saves.
  readList.mockResolvedValue(["rent"]);
  assert.ok((await save()) instanceof SaveUnconfirmedError);
  assert.equal(send.mock.calls.length, 1);
  assert.equal(await save(), "saved");
  assert.equal(send.mock.calls.length, 2);
});

test("a list the server refuses does not hold the next save back", async () => {
  const { client, readList, save, send } = setup();
  await listIsRead(client);
  send.mockRejectedValueOnce(networkError()).mockResolvedValue("saved");
  readList.mockRejectedValue(answered(422, "loan_schedule_unavailable"));

  await save();
  await waitFor(() =>
    assert.equal(client.getQueryState(listKey)?.status, "error"),
  );
  assert.equal(await save(), "saved");
});

test("a connection still down after the save holds the next one back", async () => {
  const { client, save, send } = setup();
  await listIsRead(client);
  send.mockImplementationOnce(() => {
    onlineManager.setOnline(false);
    return Promise.reject(networkError());
  });
  send.mockResolvedValue("saved");

  await save();
  assert.ok((await save()) instanceof SaveUnconfirmedError);
  assert.equal(send.mock.calls.length, 1);

  act(() => onlineManager.setOnline(true));
  await listIsRead(client);
  await save();
  await save();
  assert.equal(send.mock.calls.length, 2);
});

test("offline it fails at once, as not saved, and is not sent later", async () => {
  const { client, save, send } = setup();
  await listIsRead(client);
  onlineManager.setOnline(false);
  const refused = networkError();
  send.mockRejectedValueOnce(refused);

  assert.equal(await save(), refused);
  act(() => onlineManager.setOnline(true));
  await client.resumePausedMutations();
  assert.equal(send.mock.calls.length, 1);
});

test("an answer that refuses the save is passed on, and the next save is sent", async () => {
  const { client, save, send } = setup();
  await listIsRead(client);
  for (const refusal of [
    answered(400),
    answered(409, "tag_name_taken"),
    answered(429),
    answered(501, "feature_disabled"),
  ]) {
    send.mockRejectedValueOnce(refusal);
    assert.equal(await save(), refusal);
  }
  assert.equal(send.mock.calls.length, 4);
});

test("the same save pressed twice at once is sent once; another one is sent too", async () => {
  const { client, result, send } = setup();
  await listIsRead(client);
  let answer!: (value: string) => void;
  send.mockImplementationOnce(
    () => new Promise((resolve) => (answer = resolve)),
  );
  send.mockResolvedValue("other");

  await act(async () => {
    const first = result.current.mutateAsync("rent");
    const second = result.current.mutateAsync("rent");
    const other = result.current.mutateAsync("food");
    await vi.waitFor(() => assert.equal(send.mock.calls.length, 2));
    answer("saved");
    assert.deepEqual(await Promise.all([first, second, other]), [
      "saved",
      "saved",
      "other",
    ]);
  });

  // Not the same press: the person means a second one.
  await act(async () => {
    await result.current.mutateAsync("rent");
  });
  assert.equal(send.mock.calls.length, 3);
});
