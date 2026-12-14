// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup } from "@testing-library/react";
import { afterEach, test, vi } from "vitest";

import { runMutation } from "@/lib/query/mutation-test-utils";
import {
  inScreenOrder,
  refetchesAfter,
  screensRefetchedBy,
  SPENDING_SCREENS,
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

test("an applied categorization refreshes the lists, the category totals, reports and budgets", async () => {
  apiMock.post.mockResolvedValue({ data: { proposal: { id: 4 } } });

  const { refetched, twice } = await screensRefetchedBy((client) =>
    runMutation(client, useApplyAssistantProposal, 4),
  );

  assert.equal(
    apiMock.post.mock.calls[0]?.[0],
    "/v1/assistant/proposals/4/apply",
  );
  assert.deepEqual(twice, []);
  assert.deepEqual(refetched, inScreenOrder(SPENDING_SCREENS));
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
