// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import HeroActions from "@/components/landing/sections/HeroActions";
import { appSignupUrl } from "@/lib/appLinks";
import StickyMobileCta from "./StickyMobileCta";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function renderPage({ withHero = true, scrollY = 0 } = {}) {
  const desktop = { matches: false };
  vi.stubGlobal("matchMedia", () => desktop);
  vi.stubGlobal("innerHeight", 640);
  vi.stubGlobal("scrollY", scrollY);
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    if (this.matches("[data-site-header]")) return new DOMRect(0, 0, 360, 65);
    if (this.matches("[data-hero-actions]")) return new DOMRect(0, 740 - window.scrollY, 312, 100);
    if (this.matches("h1")) return new DOMRect(0, 100 - window.scrollY, 312, 65);
    return new DOMRect(0, 1800 - window.scrollY, 312, 44);
  });
  render(
    <>
      <header data-site-header />
      <main>
        <h1>Net worth</h1>
        {withHero && <HeroActions locale="en" demoPosition="feature_hero" />}
        <a href={appSignupUrl("en")}>Sign up below</a>
      </main>
      <StickyMobileCta locale="en" />
    </>,
  );
  return desktop;
}

function scrollToY(y: number) {
  vi.stubGlobal("scrollY", y);
  fireEvent.scroll(window);
}

const stickyLogin = () => screen.queryByRole("link", { name: "Login" });

it("waits for the entire hero row to pass the header, even if it starts below the screen", () => {
  renderPage();
  expect(stickyLogin()).toBeNull();
  scrollToY(50);
  expect(stickyLogin()).toBeNull();
  scrollToY(774);
  expect(stickyLogin()).toBeNull();
  scrollToY(775);
  expect(stickyLogin()).not.toBeNull();
  scrollToY(774);
  expect(stickyLogin()).toBeNull();
});

it("handles restored scroll positions and makes room for later signup buttons", () => {
  const desktop = renderPage({ scrollY: 900 });
  expect(stickyLogin()).not.toBeNull();
  scrollToY(1161);
  expect(stickyLogin()).toBeNull();
  scrollToY(1800);
  expect(stickyLogin()).not.toBeNull();
  desktop.matches = true;
  fireEvent.resize(window);
  expect(stickyLogin()).toBeNull();
  desktop.matches = false;
  fireEvent.resize(window);
  expect(stickyLogin()).not.toBeNull();
  scrollToY(0);
  expect(stickyLogin()).toBeNull();
});

it("waits for the title on pages with no hero buttons", () => {
  renderPage({ withHero: false });
  scrollToY(99);
  expect(stickyLogin()).toBeNull();
  scrollToY(100);
  expect(stickyLogin()).not.toBeNull();
});
