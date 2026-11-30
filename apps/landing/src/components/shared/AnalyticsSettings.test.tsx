// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  ANALYTICS_CHOICE_COOKIE,
  CONSENT_STORAGE_KEY,
  createConsentDecision,
  readAnalyticsChoiceCookie,
  readConsentDecision,
  writeConsentDecision,
} from "@/lib/consent";
import { applyTrackingConsent } from "@/lib/gtm";
import { applyPostHogConsent } from "@/lib/posthog";
import { getTranslations } from "@/lib/translations";
import { AnalyticsSettings } from "./AnalyticsSettings";
import Footer from "./Footer";

vi.mock("@/lib/posthog", () => ({
  applyPostHogConsent: vi.fn(),
  capturePostHogEvent: vi.fn(),
  getPostHogVisitorId: () => undefined,
}));
vi.mock("@/lib/gtm", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/gtm")>()),
  applyTrackingConsent: vi.fn(),
}));

const t = getTranslations("en");
const panel = () => screen.queryByRole("dialog", { name: t("global.analyticsSettings.title") });

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  document.cookie = `${ANALYTICS_CHOICE_COOKIE}=; Max-Age=0; path=/`;
  window.history.replaceState(null, "", "/");
  vi.mocked(applyPostHogConsent).mockClear();
  vi.mocked(applyTrackingConsent).mockClear();
});

describe("analytics settings", () => {
  it("shows nothing on a first visit and starts analytics, without Google Tag Manager", () => {
    render(<AnalyticsSettings locale="en" />);

    expect(panel()).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    expect(applyPostHogConsent).toHaveBeenCalledWith(expect.objectContaining({ analytics: true }));
    expect(applyTrackingConsent).toHaveBeenCalledWith(expect.objectContaining({ ads: false }));
    expect(window.localStorage.getItem(CONSENT_STORAGE_KEY)).toBeNull();
  });

  it("opens from the footer's link, and Escape closes it and returns focus there", async () => {
    const user = userEvent.setup();
    render(
      <>
        <Footer locale="en" />
        <AnalyticsSettings locale="en" />
      </>,
    );
    const link = screen.getByRole("link", { name: t("footer.analyticsSettings") });

    await user.click(link);

    expect(panel()).not.toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: t("global.analyticsSettings.title") }));
    expect(screen.getByRole("checkbox", { name: new RegExp(t("global.analyticsSettings.analyticsTitle").replace(/[()]/g, "\\$&")) })).toHaveProperty("checked", true);
    expect(screen.getByRole("checkbox", { name: new RegExp(t("global.analyticsSettings.adsTitle").replace(/[()]/g, "\\$&")) })).toHaveProperty("checked", false);

    await user.keyboard("{Escape}");
    await act(() => new Promise((resolve) => requestAnimationFrame(() => resolve(undefined))));

    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(link);
  });

  it("opens from #analytics-settings in the address, on load and when the fragment changes", () => {
    window.history.replaceState(null, "", "/en#analytics-settings");
    const { unmount } = render(<AnalyticsSettings locale="en" />);
    expect(panel()).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: t("global.analyticsSettings.close") }));
    expect(panel()).toBeNull();
    expect(window.location.hash).toBe("");
    unmount();

    render(<AnalyticsSettings locale="en" />);
    expect(panel()).toBeNull();
    act(() => {
      window.location.hash = "analytics-settings";
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    expect(panel()).not.toBeNull();
  });

  it("turns analytics off, remembers it, and applies it on the next page", async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", "/en#analytics-settings");
    const { unmount } = render(<AnalyticsSettings locale="en" />);

    await user.click(screen.getByRole("checkbox", { name: new RegExp(t("global.analyticsSettings.analyticsTitle").replace(/[()]/g, "\\$&")) }));
    await user.click(screen.getByRole("button", { name: t("global.analyticsSettings.save") }));

    expect(screen.getByRole("status").textContent).toBe(t("global.analyticsSettings.saved"));
    expect(applyPostHogConsent).toHaveBeenLastCalledWith(expect.objectContaining({ analytics: false }));
    expect(readConsentDecision(window.localStorage).purposes).toMatchObject({ analytics: false, ads: false });
    // Shared with the docs site, which reads it too.
    expect(readAnalyticsChoiceCookie()).toBe("off");
    unmount();
    vi.mocked(applyPostHogConsent).mockClear();
    window.history.replaceState(null, "", "/en");

    render(<AnalyticsSettings locale="en" />);

    expect(panel()).toBeNull();
    expect(applyPostHogConsent).toHaveBeenCalledWith(expect.objectContaining({ analytics: false }));
  });

  it("loads Google Tag Manager only once Advertising is turned on", async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", "/en#analytics-settings");
    render(<AnalyticsSettings locale="en" />);

    await user.click(screen.getByRole("checkbox", { name: new RegExp(t("global.analyticsSettings.adsTitle").replace(/[()]/g, "\\$&")) }));
    await user.click(screen.getByRole("button", { name: t("global.analyticsSettings.save") }));

    expect(applyTrackingConsent).toHaveBeenLastCalledWith(expect.objectContaining({ ads: true }));
  });

  it("turns Advertising off with Analytics, and offers it only with Analytics on", async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", "/en#analytics-settings");
    render(<AnalyticsSettings locale="en" />);
    const ads = () => screen.getByRole("checkbox", { name: new RegExp(t("global.analyticsSettings.adsTitle").replace(/[()]/g, "\\$&")) });
    const analytics = () => screen.getByRole("checkbox", { name: new RegExp(t("global.analyticsSettings.analyticsTitle").replace(/[()]/g, "\\$&")) });

    await user.click(ads());
    await user.click(analytics());

    expect((ads() as HTMLInputElement).checked).toBe(false);
    expect((ads() as HTMLInputElement).disabled).toBe(true);
    await user.click(screen.getByRole("button", { name: t("global.analyticsSettings.save") }));
    expect(readConsentDecision(window.localStorage).purposes).toMatchObject({ analytics: false, ads: false });
  });

  it("starts no analytics when it was turned off on the docs site, which shares the choice", () => {
    document.cookie = `${ANALYTICS_CHOICE_COOKIE}=off; path=/`;

    render(<AnalyticsSettings locale="en" />);

    expect(applyPostHogConsent).toHaveBeenCalledWith(expect.objectContaining({ analytics: false }));
  });

  it("keeps a stored refusal from before the default changed", () => {
    writeConsentDecision(window.localStorage, createConsentDecision({ analytics: false, ads: false }));

    render(<AnalyticsSettings locale="en" />);

    expect(applyPostHogConsent).toHaveBeenCalledWith(expect.objectContaining({ analytics: false }));
  });
});
