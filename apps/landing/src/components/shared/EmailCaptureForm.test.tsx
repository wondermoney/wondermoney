// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import EmailCaptureForm from "./EmailCaptureForm";
import { RECAPTCHA_SITE_KEY, recaptchaScriptUrl } from "@/lib/recaptcha";

afterEach(() => {
  cleanup();
  document.head.replaceChildren();
  window.grecaptcha = undefined;
});

function recaptchaScripts(): NodeListOf<HTMLScriptElement> {
  return document.querySelectorAll("script[src*='recaptcha']");
}

describe("EmailCaptureForm", () => {
  it("does not request the reCAPTCHA script on render", () => {
    render(<EmailCaptureForm locale="en" source="footer" />);

    expect(recaptchaScripts()).toHaveLength(0);
  });

  it("requests the reCAPTCHA script once the email field is focused", async () => {
    const user = userEvent.setup();
    render(<EmailCaptureForm locale="en" source="footer" />);

    await user.click(screen.getByLabelText(/email/i));

    const scripts = recaptchaScripts();
    expect(scripts).toHaveLength(1);
    expect(scripts[0]?.getAttribute("src")).toBe(recaptchaScriptUrl(RECAPTCHA_SITE_KEY));
  });
});
