// @vitest-environment jsdom

import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import {
  ANALYTICS_CHOICE_COOKIE,
  createConsentDecision,
  publishConsentDecision,
  readConsentDecision,
  writeConsentDecision,
} from "@/lib/consent";
import { capturePostHogEvent } from "@/lib/posthog";
import ToolFeedback from "./ToolFeedback";

vi.mock("@/lib/posthog", () => ({ capturePostHogEvent: vi.fn() }));

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  document.cookie = `${ANALYTICS_CHOICE_COOKIE}=; Max-Age=0; path=/`;
  vi.mocked(capturePostHogEvent).mockClear();
});

it("records one positive vote and leaves the comment field closed", async () => {
  const user = userEvent.setup();
  render(<ToolFeedback locale="en" tool="mortgage" />);
  const up = screen.getByRole("button", { name: "Yes, it answered my question" });
  const down = screen.getByRole("button", { name: "No, it didn’t answer my question" });

  await user.click(up);
  await user.click(up);
  await user.click(down);

  expect(capturePostHogEvent).toHaveBeenCalledExactlyOnceWith("tool_feedback", {
    tool: "mortgage",
    locale: "en",
    rating: "up",
    feedback_id: expect.any(String),
  });
  expect(up.getAttribute("aria-pressed")).toBe("true");
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.getByRole("status").textContent).toBe("Thanks for your feedback.");
});

it("records a negative vote immediately and links an optional comment to it", async () => {
  const user = userEvent.setup();
  render(<ToolFeedback locale="en" tool="fire" />);
  await user.click(screen.getByRole("button", { name: "No, it didn’t answer my question" }));

  const [[event, properties]] = vi.mocked(capturePostHogEvent).mock.calls;
  expect(event).toBe("tool_feedback");
  expect(properties).toEqual({ tool: "fire", locale: "en", rating: "down", feedback_id: expect.any(String) });

  const comment = screen.getByRole("textbox", { name: "What was missing? (optional)" });
  const send = screen.getByRole("button", { name: "Send comment" });
  expect(comment.getAttribute("maxlength")).toBe("300");
  await user.type(comment, "   ");
  await user.click(send);
  expect(capturePostHogEvent).toHaveBeenCalledTimes(1);

  await user.type(comment, "I wanted a monthly estimate.  ");
  await user.click(send);
  expect(capturePostHogEvent).toHaveBeenNthCalledWith(2, "tool_feedback_comment", {
    tool: "fire",
    locale: "en",
    feedback_id: properties?.feedback_id,
    comment: "I wanted a monthly estimate.",
  });
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.getByRole("status").textContent).toBe("Thanks for your comment.");
});

it("hides feedback while analytics is off and follows changes on the page", () => {
  const off = createConsentDecision({ analytics: false, ads: false });
  writeConsentDecision(window.localStorage, off);
  render(<ToolFeedback locale="pt" tool="fire" />);

  expect(screen.queryByRole("group")).toBeNull();
  act(() => {
    const previous = readConsentDecision(window.localStorage);
    const on = createConsentDecision({ analytics: true, ads: false });
    writeConsentDecision(window.localStorage, on);
    publishConsentDecision(window, previous, on);
  });
  expect(screen.getByRole("group", { name: "Esta ferramenta respondeu à tua pergunta?" })).toBeDefined();
  act(() => {
    const previous = readConsentDecision(window.localStorage);
    writeConsentDecision(window.localStorage, off);
    publishConsentDecision(window, previous, off);
  });
  expect(screen.queryByRole("group")).toBeNull();
  expect(capturePostHogEvent).not.toHaveBeenCalled();
});
