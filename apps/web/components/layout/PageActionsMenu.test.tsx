// @vitest-environment jsdom
import assert from "node:assert/strict";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test, vi } from "vitest";

import {
  instanceFeatures,
  queryClientWithInstance,
} from "@/lib/api/instance/instance-fixture";

import messages from "../../messages/en/common.json";
import { ImportTransactionsMenu } from "./PageActionsMenu";

afterEach(cleanup);

function renderMenu(client: QueryClient) {
  const onImport = vi.fn();
  render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <ImportTransactionsMenu onImport={onImport} />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  return onImport;
}

test("the ledger has no empty Actions button when file storage is off", () => {
  renderMenu(queryClientWithInstance(instanceFeatures({ fileStorage: false })));
  assert.ok(!screen.queryByRole("button", { name: "Actions" }));
});

test("the import action waits for confirmation and opens the dialog once", async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { enabled: false } },
  });
  const onImport = renderMenu(client);
  assert.ok(!screen.queryByRole("button", { name: "Actions" }));
  client.setQueryData(["instance"], { features: instanceFeatures() });
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "Actions" }));
  await user.click(
    screen.getByRole("menuitem", { name: "Import transactions" }),
  );
  await waitFor(() => assert.equal(onImport.mock.calls.length, 1));
});
