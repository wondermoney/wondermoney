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
import { toast } from "sonner";
import { afterEach, test, vi } from "vitest";

import {
  SAVE_UNCONFIRMED_TOAST_ID,
  SaveUnconfirmedError,
} from "@/lib/api/errors";
import type { KeyedRequestConfig } from "@/lib/api/request-key";
import { useOpening } from "@/lib/hooks/use-opening";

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
  const send =
    vi.fn<(name: string, keyed: KeyedRequestConfig) => Promise<string>>();
  const readList = vi.fn<() => Promise<string[]>>().mockResolvedValue([]);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { rerender, result } = renderHook(
    ({ open, parent }: { open?: boolean; parent?: string }) => {
      useOpening({ open });
      useQuery({ queryKey: listKey, queryFn: readList });
      return useAdditiveMutation({
        lists: [parent ? [...listKey, parent] : listKey],
        mutationFn: send,
      });
    },
    { initialProps: {}, wrapper },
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
  /** The key of each request, in the order they were sent. */
  const keys = () =>
    send.mock.calls.map(([, { headers }]) => headers["Idempotency-Key"]);
  return { client, keys, readList, rerender, result, save, send };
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
  test(`after ${name} the save is unconfirmed, the list is read again, and a repeat has the same key`, async () => {
    const { client, keys, readList, save, send } = setup();
    await listIsRead(client);
    send.mockRejectedValueOnce(lost).mockResolvedValue("saved");

    const error = await save();
    assert.ok(error instanceof SaveUnconfirmedError);
    assert.equal(error.cause, lost);
    await waitFor(() => assert.equal(readList.mock.calls.length, 2));
    await listIsRead(client);

    assert.equal(await save(), "saved");
    const [first, second] = keys();
    assert.match(first!, /^[\w-]{16,100}$/);
    assert.equal(second, first);

    // Confirmed: the same thing again is a save of its own.
    assert.equal(await save(), "saved");
    assert.equal(keys().length, 3);
    assert.notEqual(keys()[2], first);
  });
}

test("the warning goes away once a repeat is confirmed, and stays while it is not", async () => {
  const dismiss = vi.spyOn(toast, "dismiss");
  const { client, save, send } = setup();
  await listIsRead(client);
  send.mockResolvedValueOnce("saved");
  await save("first");
  // A save that went through at once leaves a warning about another one alone.
  assert.equal(dismiss.mock.calls.length, 0);

  send
    .mockRejectedValueOnce(networkError())
    .mockRejectedValueOnce(networkError())
    .mockResolvedValueOnce("saved");
  await save();
  await save();
  assert.equal(dismiss.mock.calls.length, 0);
  assert.equal(await save(), "saved");
  assert.deepEqual(dismiss.mock.calls, [[SAVE_UNCONFIRMED_TOAST_ID]]);
  dismiss.mockRestore();
});

test("while the list cannot be read, the same save is sent again, and a changed one reads it instead", async () => {
  const { client, keys, readList, save, send } = setup();
  await listIsRead(client);
  send
    .mockRejectedValueOnce(networkError())
    .mockRejectedValueOnce(networkError())
    .mockResolvedValue("saved");
  readList.mockRejectedValue(networkError());

  await save();
  assert.ok((await save()) instanceof SaveUnconfirmedError);
  assert.equal(send.mock.calls.length, 2);
  assert.ok((await save("rent 2")) instanceof SaveUnconfirmedError);
  assert.equal(send.mock.calls.length, 2);

  // The list is back. This press shows it, and the next one saves.
  readList.mockResolvedValue(["rent"]);
  assert.ok((await save("rent 2")) instanceof SaveUnconfirmedError);
  assert.equal(send.mock.calls.length, 2);
  assert.equal(await save("rent 2"), "saved");
  assert.deepEqual(new Set(keys()).size, 1);
  assert.equal(keys().length, 3);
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
  assert.equal(await save("food"), "saved");
});

test("a connection still down after the save holds a changed one back, and never calls a repeat unsaved", async () => {
  const { client, keys, save, send } = setup();
  await listIsRead(client);
  send.mockImplementationOnce(() => {
    onlineManager.setOnline(false);
    return Promise.reject(networkError());
  });
  send.mockRejectedValueOnce(networkError()).mockResolvedValue("saved");

  await save();
  assert.ok((await save("food")) instanceof SaveUnconfirmedError);
  assert.equal(send.mock.calls.length, 1);
  assert.ok((await save()) instanceof SaveUnconfirmedError);
  assert.equal(send.mock.calls.length, 2);

  act(() => onlineManager.setOnline(true));
  await listIsRead(client);
  await save("food");
  assert.equal(await save("food"), "saved");
  assert.equal(keys().length, 3);
  assert.equal(new Set(keys()).size, 1);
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

test("an answer that refuses the save is passed on, and the next save has a new key", async () => {
  const { client, keys, save, send } = setup();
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
  assert.equal(new Set(keys()).size, 4);
});

test("a refused repeat keeps the key: the first save may still be there", async () => {
  const { client, keys, save, send } = setup();
  await listIsRead(client);
  const refusal = answered(429);
  send
    .mockRejectedValueOnce(networkError())
    .mockRejectedValueOnce(refusal)
    .mockResolvedValue("saved");

  await save();
  assert.equal(await save(), refusal);
  assert.equal(await save(), "saved");
  assert.equal(keys().length, 3);
  assert.equal(new Set(keys()).size, 1);
});

test("changed after a lost answer, it keeps the key, and gets its own only once the API says the first was saved", async () => {
  const { client, keys, readList, save, send } = setup();
  await listIsRead(client);
  send
    .mockRejectedValueOnce(networkError())
    .mockRejectedValueOnce(answered(422, "request_key_reused"))
    .mockResolvedValue("saved");

  await save();
  await waitFor(() => assert.equal(readList.mock.calls.length, 2));
  await listIsRead(client);
  assert.ok((await save("rent 2")) instanceof SaveUnconfirmedError);
  assert.equal(keys()[1], keys()[0]);
  await waitFor(() => assert.equal(readList.mock.calls.length, 3));
  await listIsRead(client);

  assert.equal(await save("rent 2"), "saved");
  assert.equal(keys().length, 3);
  assert.notEqual(keys()[2], keys()[0]);
});

test("while the API works on the first one, the same key is sent again by itself", async () => {
  const { client, keys, save, send } = setup();
  await listIsRead(client);
  send
    .mockRejectedValueOnce(answered(409, "request_key_in_progress"))
    .mockResolvedValueOnce("saved");
  assert.equal(await save(), "saved");
  assert.equal(keys().length, 2);
  assert.equal(new Set(keys()).size, 1);
});

test("the same save pressed twice at once is sent once; another one is sent too, with its own key", async () => {
  const { client, keys, result, send } = setup();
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
  assert.equal(new Set(keys()).size, 3);
});

test("closed and opened again, the same save is a new entry, once the list has been read", async () => {
  const { client, keys, readList, rerender, save, send } = setup();
  await listIsRead(client);
  rerender({ open: true });
  send.mockRejectedValueOnce(networkError()).mockResolvedValue("saved");
  await save();
  await waitFor(() => assert.equal(readList.mock.calls.length, 2));
  await listIsRead(client);
  rerender({ open: false });
  rerender({ open: true });

  assert.equal(await save(), "saved");
  assert.equal(keys().length, 2);
  assert.notEqual(keys()[1], keys()[0]);
});

test("opened again while the list cannot be read, nothing is sent until it is", async () => {
  const { client, keys, readList, rerender, save, send } = setup();
  await listIsRead(client);
  rerender({ open: true });
  send.mockRejectedValueOnce(networkError()).mockResolvedValue("saved");
  readList.mockRejectedValue(networkError());
  await save();
  rerender({ open: false });
  rerender({ open: true });

  assert.ok((await save()) instanceof SaveUnconfirmedError);
  assert.ok((await save()) instanceof SaveUnconfirmedError);
  readList.mockResolvedValue(["rent"]);
  // This press shows the list, and the next one saves.
  assert.ok((await save()) instanceof SaveUnconfirmedError);
  assert.equal(send.mock.calls.length, 1);

  assert.equal(await save(), "saved");
  assert.equal(keys().length, 2);
  assert.notEqual(keys()[1], keys()[0]);
});

test("opened again while the first save is still on its way, the same one is neither sent nor called saved", async () => {
  const { client, keys, rerender, result, save, send } = setup();
  await listIsRead(client);
  rerender({ open: true });
  let answer!: (value: string) => void;
  send.mockImplementationOnce(
    () => new Promise((resolve) => (answer = resolve)),
  );
  send.mockResolvedValue("saved");
  let first!: Promise<string>;
  act(() => {
    first = result.current.mutateAsync("rent");
  });
  await vi.waitFor(() => assert.equal(send.mock.calls.length, 1));
  rerender({ open: false });
  rerender({ open: true });

  assert.ok((await save()) instanceof SaveUnconfirmedError);
  assert.equal(send.mock.calls.length, 1);
  await act(async () => {
    answer("saved");
    assert.equal(await first, "saved");
  });
  assert.equal(await save(), "saved");
  assert.notEqual(keys()[1], keys()[0]);
});

test("a dialog opened and closed over the form does not end its key", async () => {
  const { client, keys, rerender, save, send } = setup();
  await listIsRead(client);
  rerender({ open: true });
  send.mockRejectedValueOnce(networkError()).mockResolvedValue("saved");
  await save();
  const picker = renderHook(() => useOpening({ open: true }));
  picker.unmount();
  assert.equal(await save(), "saved");
  assert.equal(keys()[1], keys()[0]);
});

test("another loan or goal on the same page has a key of its own, and the first one keeps its", async () => {
  const { client, keys, rerender, save, send } = setup();
  rerender({ parent: "loan 1" });
  await listIsRead(client);
  send
    .mockRejectedValueOnce(networkError())
    .mockResolvedValueOnce("other")
    .mockResolvedValue("saved");

  await save();
  rerender({ parent: "loan 2" });
  assert.equal(await save(), "other");
  rerender({ parent: "loan 1" });
  assert.equal(await save(), "saved");
  const [first, other, repeat] = keys();
  assert.notEqual(other, first);
  assert.equal(repeat, first);
});
