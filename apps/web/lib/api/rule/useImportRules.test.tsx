// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup } from "@testing-library/react";
import { afterEach, test, vi } from "vitest";

import { runMutation } from "@/lib/query/mutation-test-utils";
import { screensRefetchedBy } from "@/lib/query/refetch-test-utils";

import { useImportRules } from "./useRules";

const apiMock = vi.hoisted(() => ({ post: vi.fn() }));
vi.mock("@/lib/api/api", () => ({ default: apiMock }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const file = { rules: [] };

test("an import that creates categories refreshes the category lists and pickers", async () => {
  apiMock.post.mockResolvedValue({ data: { imported: 2 } });

  const { refetched } = await screensRefetchedBy((client) =>
    runMutation(client, useImportRules, {
      file,
      createCategories: true,
      dryRun: false,
    }),
  );

  assert.deepEqual(refetched, ["categories", "configs"]);
});

test("an import that creates no categories leaves the category lists alone", async () => {
  apiMock.post.mockResolvedValue({ data: { imported: 2 } });

  const { refetched } = await screensRefetchedBy((client) =>
    runMutation(client, useImportRules, {
      file,
      createCategories: false,
      dryRun: false,
    }),
  );

  assert.deepEqual(refetched, []);
});
