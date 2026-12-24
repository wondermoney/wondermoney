// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup } from "@testing-library/react";
import { afterEach, test, vi } from "vitest";

import { runMutation } from "@/lib/query/mutation-test-utils";
import {
  inScreenOrder,
  refetchesAfter,
  RETYPED_SCREENS,
  screensRefetchedBy,
  TRANSACTION_SCREENS,
} from "@/lib/query/refetch-test-utils";

import { ASSISTANT_PROPOSALS_KEY } from "./useAssistantProposals";
import {
  useApplyAssistantProposal,
  useRejectAssistantProposal,
} from "./useDecideAssistantProposal";

const apiMock = vi.hoisted(() => ({ post: vi.fn() }));
vi.mock("@/lib/api/api", () => ({ default: apiMock }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

test("an applied categorization refreshes the lists, the totals, reports, budgets, bills and groups", async () => {
  apiMock.post.mockResolvedValue({
    data: { proposal: { id: 4, kind: "categorize_transactions" } },
  });

  const { refetched, twice } = await screensRefetchedBy((client) =>
    runMutation(client, useApplyAssistantProposal, 4),
  );

  assert.equal(
    apiMock.post.mock.calls[0]?.[0],
    "/v1/assistant/proposals/4/apply",
  );
  assert.deepEqual(twice, []);
  assert.deepEqual(refetched, inScreenOrder(RETYPED_SCREENS));
});

test("an applied review or note refreshes only the lists", async () => {
  for (const kind of [
    "mark_transactions_reviewed",
    "update_transaction_note",
  ]) {
    apiMock.post.mockResolvedValue({ data: { proposal: { id: 4, kind } } });
    const { refetched, twice } = await screensRefetchedBy((client) =>
      runMutation(client, useApplyAssistantProposal, 4),
    );
    assert.deepEqual(twice, []);
    assert.deepEqual(refetched, inScreenOrder(TRANSACTION_SCREENS));
  }
});

test("a dismissed proposal refreshes only the proposals", async () => {
  apiMock.post.mockResolvedValue({ data: { proposal: { id: 4 } } });

  const { refetched } = await screensRefetchedBy((client) =>
    runMutation(client, useRejectAssistantProposal, 4),
  );
  const proposals = await refetchesAfter([ASSISTANT_PROPOSALS_KEY], (client) =>
    runMutation(client, useRejectAssistantProposal, 4),
  );

  assert.deepEqual(refetched, []);
  assert.deepEqual([...proposals.values()], [1]);
});
