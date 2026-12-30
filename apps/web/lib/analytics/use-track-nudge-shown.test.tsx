// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, it, vi } from "vitest";

const { track } = vi.hoisted(() => ({ track: vi.fn() }));
vi.mock("./track", () => ({ track }));

import type { AnalyticsInAppNudge } from "@wondermoney/shared/analytics";

import { useTrackNudgeShown } from "./use-track-nudge-shown";

function NudgeProbe({
  nudge,
  visible,
}: {
  nudge: AnalyticsInAppNudge;
  visible: boolean;
}) {
  useTrackNudgeShown(nudge, visible);
  return null;
}

afterEach(() => {
  cleanup();
  track.mockReset();
});

describe("useTrackNudgeShown", () => {
  it("emits shown once when visible becomes true and never again on re-renders", () => {
    const { rerender } = render(
      <NudgeProbe nudge="setup_checklist" visible={false} />,
    );
    assert.equal(track.mock.calls.length, 0);

    rerender(<NudgeProbe nudge="setup_checklist" visible />);
    assert.deepEqual(track.mock.calls, [
      [
        "in_app_nudge_interacted",
        { action: "shown", nudge: "setup_checklist" },
      ],
    ]);

    rerender(<NudgeProbe nudge="setup_checklist" visible />);
    assert.equal(track.mock.calls.length, 1);
  });
});
