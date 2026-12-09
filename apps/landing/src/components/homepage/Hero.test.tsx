// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { appSignupUrl } from "@/lib/appLinks";
import { capturePostHogEvent, recordPostHogVariantExposure, subscribeToPostHogVariant } from "@/lib/posthog";

import Hero from "./Hero";

vi.mock("./previews/HeroMosaic", () => ({ default: () => null }));
vi.mock("@/lib/posthog", () => ({
  LANDING_SUPER_PROPERTIES: { environment: "production" },
  capturePostHogEvent: vi.fn(),
  recordPostHogVariantExposure: vi.fn(),
  subscribeToPostHogVariant: vi.fn(),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  window.history.replaceState(null, "", "/");
});

it("tests the Portuguese signup copy while keeping the same signup destination", () => {
  window.history.replaceState(null, "", "/pt");
  render(<Hero locale="pt" />);
  expect(screen.getByRole("link", { name: "Começa grátis" }).getAttribute("href")).toBe(appSignupUrl("pt"));
  expect(recordPostHogVariantExposure).not.toHaveBeenCalled();

  const [key, variantChanged] = vi.mocked(subscribeToPostHogVariant).mock.calls[0]!;
  expect(key).toBe("pt-homepage-signup-next-step");
  act(() => variantChanged("control"));
  expect(screen.getByRole("link", { name: "Começa grátis" })).toBeDefined();
  expect(recordPostHogVariantExposure).toHaveBeenLastCalledWith(key, "control");

  act(() => variantChanged("test"));
  const link = screen.getByRole("link", { name: "Criar conta grátis" });
  expect(link.getAttribute("href")).toBe(appSignupUrl("pt"));
  expect(screen.getByText("Cria o teu primeiro orçamento sem precisares de ligar um banco.")).toBeDefined();
  expect(recordPostHogVariantExposure).toHaveBeenLastCalledWith(key, "test");
  link.addEventListener("click", (event) => event.preventDefault(), { once: true });
  fireEvent.click(link);
  expect(capturePostHogEvent).toHaveBeenCalledWith("cta_click", {
    cta_position: "homepage_hero",
    page_type: "homepage",
    homepage_signup_cta_variant: "test",
  });
});

it("does not enrol other homepage locales", () => {
  render(<Hero locale="en" />);
  expect(screen.getByRole("link", { name: "Start free" })).toBeDefined();
  expect(subscribeToPostHogVariant).not.toHaveBeenCalled();
  expect(recordPostHogVariantExposure).not.toHaveBeenCalled();
});
