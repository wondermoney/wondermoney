import { describe, expect, it } from "vitest";

import { importFailureReason } from "./import-failure";

describe("importFailureReason", () => {
  it.each([
    [undefined, "unknown"],
    [null, "unknown"],
    [new Error("private.pdf account 123 balance 99"), "unknown"],
    [{ response: { status: 413 } }, "size_limit"],
    [
      new Error("Network Error: https://storage.example/private.pdf"),
      "network",
    ],
    [
      { response: { status: 403, data: { message: "private.pdf" } } },
      "storage",
    ],
    [{ response: { status: 429 } }, "rate_limited"],
  ])("reduces a PUT failure to an allowlisted reason", (error, reason) => {
    expect(importFailureReason(error, "file_put")).toBe(reason);
  });

  it("does not infer storage from an API 5xx or reuse an arbitrary server code", () => {
    expect(
      importFailureReason(
        {
          response: {
            status: 503,
            data: { code: "storage", message: "private.pdf" },
          },
        },
        "presign",
      ),
    ).toBe("unknown");
  });
});
