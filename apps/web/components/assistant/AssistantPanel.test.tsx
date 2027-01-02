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
import { afterEach, test, vi } from "vitest";

import messages from "../../messages/en/common.json";
import AssistantPanel from "./AssistantPanel";

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock("@/lib/api/api", () => ({ default: api }));
vi.mock("@/lib/utils/useMediaQuery", () => ({ useMediaQuery: () => true }));
vi.mock("./AssistantChat", () => ({ default: () => <div role="log" /> }));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

async function openPanel() {
  api.get.mockResolvedValue({
    data: { consent: { assistantEnabled: false, launcherHidden: false } },
  });
  const close = vi.fn();
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <QueryClientProvider client={new QueryClient()}>
        <AssistantPanel open onOpenChange={close} />
      </QueryClientProvider>
    </NextIntlClientProvider>,
  );
  const enable = await screen.findByRole("button", {
    name: messages.assistant.consent.enable,
  });
  assert.equal(api.post.mock.calls.length, 0);
  assert.equal(screen.queryByRole("log"), null);
  return { close, enable };
}

test("chat waits for an accepted enable choice and repeated presses cannot submit again", async () => {
  const { enable } = await openPanel();
  let accept!: () => void;
  const consent = { assistantEnabled: true, launcherHidden: false };
  api.post.mockReturnValueOnce(
    new Promise((resolve) => {
      accept = () => resolve({ data: { consent } });
    }),
  );
  fireEvent.click(enable);
  await waitFor(() => assert.ok(enable.hasAttribute("disabled")));
  fireEvent.click(enable);
  assert.equal(api.post.mock.calls.length, 1);
  assert.equal(screen.queryByRole("log"), null);
  assert.deepEqual(api.post.mock.calls[0]?.[1], consent);
  api.get.mockResolvedValue({ data: { consent } });
  accept();
  assert.ok(await screen.findByRole("log"));
});

test("closing the introduction leaves consent unchanged", async () => {
  const { close } = await openPanel();
  fireEvent.click(
    screen.getByRole("button", { name: messages.assistant.close }),
  );
  assert.deepEqual(close.mock.calls, [[false]]);
  assert.equal(api.post.mock.calls.length, 0);
});

test("Not now saves a hidden launcher without enabling chat", async () => {
  const { close } = await openPanel();
  const consent = { assistantEnabled: false, launcherHidden: true };
  api.post.mockResolvedValue({ data: { consent } });
  api.get.mockResolvedValue({ data: { consent } });
  fireEvent.click(
    screen.getByRole("button", { name: messages.assistant.consent.notNow }),
  );
  await waitFor(() => assert.deepEqual(close.mock.calls, [[false]]));
  assert.deepEqual(api.post.mock.calls[0]?.[1], consent);
  assert.equal(screen.queryByRole("log"), null);
});

test.each([
  { label: messages.assistant.consent.enable, assistantEnabled: true },
  { label: messages.assistant.consent.notNow, assistantEnabled: false },
])("$label can be retried after the save is refused", async ({
  label,
  assistantEnabled,
}) => {
  const { close } = await openPanel();
  const consent = { assistantEnabled, launcherHidden: !assistantEnabled };
  api.post.mockRejectedValueOnce(
    Object.assign(new Error("Request failed with status code 403"), {
      response: { status: 403 },
    }),
  );
  const choice = screen.getByRole("button", { name: label });
  fireEvent.click(choice);

  const alert = await screen.findByRole("alert");
  assert.equal(alert.textContent, messages.assistant.consent.saveError);
  assert.equal(choice.hasAttribute("disabled"), false);
  assert.equal(close.mock.calls.length, 0);
  assert.equal(screen.queryByRole("log"), null);

  api.post.mockResolvedValueOnce({ data: { consent } });
  api.get.mockResolvedValue({ data: { consent } });
  fireEvent.click(choice);

  if (assistantEnabled) {
    assert.ok(await screen.findByRole("log"));
  } else {
    await waitFor(() => assert.deepEqual(close.mock.calls, [[false]]));
  }
  assert.equal(screen.queryByRole("alert"), null);
  assert.equal(api.post.mock.calls.length, 2);
});
