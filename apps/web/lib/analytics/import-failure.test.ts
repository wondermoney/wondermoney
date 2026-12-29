import { describe, expect, it } from "vitest";

import { importFailureReason } from "./import-failure";

describe("importFailureReason", () => {
  it.each([
    [undefined, "unknown"],
    [null, "unknown"],
    [{ code: "ECONNABORTED" }, "timeout"],
    [{ code: "ETIMEDOUT" }, "timeout"],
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
    ).toBe("server_error");
  });

  it.each([
    ["presign", 403, "feature_disabled", "feature_disabled"],
    ["presign", 403, "demo_read_only", "access_denied"],
    ["presign", 501, undefined, "feature_disabled"],
    ["presign", 418, "private.pdf", "unknown"],
    ["read", 400, "import_file_too_large", "size_limit"],
    ["read", 400, "import_file_unavailable", "storage"],
    ["read", 400, "import_file_unreadable", "unreadable"],
    ["read", 400, "bad_request", "unknown"],
    ["mapping", 400, "bad_request", "invalid_mapping"],
    ["review", 404, "not_found", "session_expired"],
    ["commit", 409, "conflict", "conflict"],
    ["commit", 429, undefined, "rate_limited"],
  ] as const)(
    "reduces a refusal at %s (%s %s) to its class",
    (at, status, code, reason) => {
      expect(importFailureReason({ response: { status, data: { code } } }, at)).toBe(
        reason,
      );
    },
  );
});
