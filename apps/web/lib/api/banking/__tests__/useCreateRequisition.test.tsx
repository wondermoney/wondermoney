// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { AxiosInstance } from "axios";
import type { ReactNode } from "react";
import { afterEach, test, vi } from "vitest";

import useCreateRequisition, { getCreateRequisition } from "../useCreateRequisition";

// Every POST starts a new bank link on the server and answers a new consent URL.
const server = vi.hoisted(() => ({ starts: [] as string[] }));

vi.mock("@/lib/api/api", () => ({
  default: {
    get: async (url: string) => {
      throw new Error(`unexpected GET ${url}`);
    },
    post: async (url: string) => {
      server.starts.push(url);
      return { data: { redirectUrl: `https://bank.example/consent/${server.starts.length}` } };
    },
  },
}));

afterEach(() => {
  cleanup();
  server.starts = [];
});

// The app's defaults: a minute of freshness, no refetch on window focus.
const appQueryClient = () =>
  new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: false, retry: false, staleTime: 60_000 } } });

const wrapperFor = (queryClient: QueryClient) =>
  function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  };

const BANK = "UFQ6OkJhbmNvIEV4ZW1wbG8";

test("starts a bank link with a POST and answers the consent URL", async () => {
  const requests: { body: unknown; method: string; url: string }[] = [];
  const record = (method: string) => async (url: string, body?: unknown) => {
    requests.push({ body, method, url });
    return { data: { redirectUrl: "https://bank.example/consent" } };
  };
  const apiClient = { get: record("get"), post: record("post") } as unknown as AxiosInstance;

  const started = await getCreateRequisition(BANK, null, apiClient);
  await getCreateRequisition(BANK, 42, apiClient);

  // A new connection says so, and a Reconnect names the connection it renews, so the API takes
  // accounts by name only from that one.
  assert.deepEqual(requests, [
    { body: { reconnectConnectionId: null }, method: "post", url: `/v1/banking/bank/${BANK}/start` },
    { body: { reconnectConnectionId: 42 }, method: "post", url: `/v1/banking/bank/${BANK}/start` },
  ]);
  assert.deepEqual(started, { redirectUrl: "https://bank.example/consent" });
});

test("starts one link however often the screen remounts or the cache is invalidated", async () => {
  const queryClient = appQueryClient();
  const wrapper = wrapperFor(queryClient);

  const first = renderHook(() => useCreateRequisition(BANK), { wrapper });
  await waitFor(() => assert.equal(first.result.current.data?.redirectUrl, "https://bank.example/consent/1"));

  // Another component using the same start mounts while the first is still on screen.
  const second = renderHook(() => useCreateRequisition(BANK), { wrapper });
  // A household change elsewhere invalidates every query.
  await act(async () => {
    await queryClient.invalidateQueries();
  });

  assert.equal(second.result.current.data?.redirectUrl, "https://bank.example/consent/1");
  assert.deepEqual(server.starts, [`/v1/banking/bank/${BANK}/start`]);
});

test("never hands a re-opened screen the consent URL of an earlier start", async () => {
  const queryClient = appQueryClient();
  const wrapper = wrapperFor(queryClient);

  const first = renderHook(() => useCreateRequisition(BANK), { wrapper });
  await waitFor(() => assert.equal(first.result.current.data?.redirectUrl, "https://bank.example/consent/1"));
  first.unmount();
  // The person closes the dialog and opens it again later.
  await act(() => new Promise((resolve) => setTimeout(resolve, 10)));

  const reopened = renderHook(() => useCreateRequisition(BANK), { wrapper });

  assert.equal(reopened.result.current.data, undefined);
  await waitFor(() => assert.equal(reopened.result.current.data?.redirectUrl, "https://bank.example/consent/2"));
  assert.equal(server.starts.length, 2);
});

test("still starts a new link when the screen asks to retry", async () => {
  const queryClient = appQueryClient();
  const { result } = renderHook(() => useCreateRequisition(BANK), { wrapper: wrapperFor(queryClient) });
  await waitFor(() => assert.equal(result.current.data?.redirectUrl, "https://bank.example/consent/1"));

  await act(async () => {
    await result.current.refetch();
  });

  await waitFor(() => assert.equal(result.current.data?.redirectUrl, "https://bank.example/consent/2"));
  assert.equal(server.starts.length, 2);
});
