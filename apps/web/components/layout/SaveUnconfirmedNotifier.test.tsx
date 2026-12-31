// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { expect, test, vi } from "vitest";

import { SaveUnconfirmedError } from "@/lib/api/errors";

import messages from "../../messages/en/common.json";
import { SaveUnconfirmedNotifier } from "./SaveUnconfirmedNotifier";

const { warning } = vi.hoisted(() => ({ warning: vi.fn() }));
vi.mock("sonner", () => ({ toast: { warning } }));

test("says that a save may have gone through, in one toast however often it is tried", async () => {
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <SaveUnconfirmedNotifier />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  const fail = (error: Error) =>
    client
      .getMutationCache()
      .build(client, { mutationFn: () => Promise.reject(error) })
      .execute(undefined)
      .catch(() => {});

  await fail(new Error("refused"));
  expect(warning).not.toHaveBeenCalled();

  await fail(new SaveUnconfirmedError());
  await fail(new SaveUnconfirmedError());
  expect(warning).toHaveBeenCalledWith(
    messages.saveUnconfirmed.title,
    expect.objectContaining({
      description: messages.saveUnconfirmed.description,
    }),
  );
  assert.equal(new Set(warning.mock.calls.map(([, o]) => o.id)).size, 1);
});
