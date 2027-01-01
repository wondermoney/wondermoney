// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, afterEach, beforeAll, test } from "vitest";

import { ChartContainer, ChartStyle } from "./chart";

const originalRect = HTMLElement.prototype.getBoundingClientRect;
const originalResizeObserver = globalThis.ResizeObserver;

beforeAll(() => {
  HTMLElement.prototype.getBoundingClientRect = () =>
    ({
      bottom: 300,
      height: 300,
      left: 0,
      right: 600,
      top: 0,
      width: 600,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
  globalThis.ResizeObserver = class {
    constructor(private readonly callback: ResizeObserverCallback) {}
    observe(target: Element) {
      this.callback(
        [
          {
            contentRect: { height: 300, width: 600 },
            target,
          } as unknown as ResizeObserverEntry,
        ],
        this,
      );
    }
    unobserve() {}
    disconnect() {}
  };
});

afterAll(() => {
  HTMLElement.prototype.getBoundingClientRect = originalRect;
  globalThis.ResizeObserver = originalResizeObserver;
});

afterEach(cleanup);

const XSS_PAYLOAD = "red;}</style><img src=x onerror=alert(1)>";

test("ChartStyle refuses style-breakout and CSS-injection payloads in colors, keys, and ids", () => {
  const ssrHtml = renderToStaticMarkup(
    <ChartStyle
      id="chart-safe"
      config={{
        evil: { color: XSS_PAYLOAD, label: "Evil" },
        themedEvil: {
          label: "Themed Evil",
          theme: {
            dark: "url(https://attacker.example/leak)",
            light: XSS_PAYLOAD,
          },
        },
        [`bad}</style><script>alert(1)</script>`]: {
          color: "#fed7aa",
          label: "Bad Key",
        },
        cssInjection: {
          color: "red; } body { background: url(https://attacker.example/x) }",
          label: "CSS Injection",
        },
        safe: { color: "#fed7aa", label: "Safe" },
      }}
    />,
  );

  assert.doesNotMatch(ssrHtml, /<img/i);
  assert.doesNotMatch(ssrHtml, /<script/i);
  assert.doesNotMatch(ssrHtml, /onerror/i);
  assert.doesNotMatch(ssrHtml, /attacker\.example/i);
  assert.match(ssrHtml, /--color-safe:\s*#fed7aa;/);

  const badIdHtml = renderToStaticMarkup(
    <ChartStyle
      id={`x]{}</style><img src=x onerror=alert(1)>`}
      config={{ safe: { color: "#fed7aa", label: "Safe" } }}
    />,
  );
  assert.equal(badIdHtml, "");

  const { container } = render(
    <ChartStyle
      id="chart-dom"
      config={{ evil: { color: XSS_PAYLOAD, label: "Evil" } }}
    />,
  );
  assert.equal(container.querySelector("img"), null);
  assert.equal(container.querySelector("style"), null);
});

test("ChartContainer sets inline custom properties for safe colors and drops malicious payloads", () => {
  const { container } = render(
    <ChartContainer
      id="budget-pie"
      config={{
        "category-0": { color: "#fed7aa", label: "Housing" },
        "category-1": { color: "var(--chart-1)", label: "Food" },
        "category-2": { color: XSS_PAYLOAD, label: "Injected" },
        "category-3": {
          color: "oklch(0.52 0.17 290)",
          label: "Oklch",
        },
        "category-4": {
          color: "hsl(var(--chart-2))",
          label: "HslVar",
        },
        "category-5": {
          color: "rgba(10, 20, 30, 0.5)",
          label: "Rgba",
        },
        "category-6": {
          color: "color-mix(in oklch, var(--chart-1) 80%, var(--foreground))",
          label: "ColorMix",
        },
      }}
    >
      <div />
    </ChartContainer>,
  );

  const chartRoot = container.querySelector<HTMLElement>("[data-chart]");
  assert.ok(chartRoot, "chart container rendered");
  assert.equal(chartRoot.style.getPropertyValue("--color-category-0"), "#fed7aa");
  assert.equal(
    chartRoot.style.getPropertyValue("--color-category-1"),
    "var(--chart-1)",
  );
  assert.equal(chartRoot.style.getPropertyValue("--color-category-2"), "");
  assert.equal(
    chartRoot.style.getPropertyValue("--color-category-3"),
    "oklch(0.52 0.17 290)",
  );
  assert.equal(
    chartRoot.style.getPropertyValue("--color-category-4"),
    "hsl(var(--chart-2))",
  );
  assert.equal(
    chartRoot.style.getPropertyValue("--color-category-5"),
    "rgba(10, 20, 30, 0.5)",
  );
  assert.equal(
    chartRoot.style.getPropertyValue("--color-category-6"),
    "color-mix(in oklch, var(--chart-1) 80%, var(--foreground))",
  );
  // Plain colors need no <style> tag at all.
  assert.equal(container.querySelector("style"), null);
  assert.equal(container.querySelector("img"), null);
});

test("ChartContainer falls back to a safe generated id when given an unsafe id prop", () => {
  const ssrHtml = renderToStaticMarkup(
    <ChartContainer
      id={`evil]</style><img src=x onerror=alert(1)>`}
      config={{
        split: {
          label: "Split",
          theme: { dark: "#eeeeee", light: "#111111" },
        },
      }}
    >
      <div />
    </ChartContainer>,
  );

  assert.doesNotMatch(ssrHtml, /<img/i);
  assert.doesNotMatch(ssrHtml, /onerror/i);
  assert.match(ssrHtml, /data-chart="chart-[a-zA-Z0-9_-]+"/);
});

test("ChartContainer preserves light and dark theme overrides safely", () => {
  const { container } = render(
    <ChartContainer
      id="themed-series"
      config={{
        same: {
          label: "Same",
          theme: { dark: "var(--primary)", light: "var(--primary)" },
        },
        split: {
          label: "Split",
          theme: { dark: "#eeeeee", light: "#111111" },
        },
      }}
    >
      <div />
    </ChartContainer>,
  );

  const chartRoot = container.querySelector<HTMLElement>("[data-chart]");
  assert.ok(chartRoot);
  assert.equal(
    chartRoot.style.getPropertyValue("--color-same"),
    "var(--primary)",
  );

  const styleEl = container.querySelector("style");
  assert.ok(styleEl, "theme-varying series emit light and dark rules");
  const css = styleEl.textContent ?? "";
  assert.match(css, /\[data-chart=chart-themed-series\]\s*\{[^}]*--color-split:\s*#111111;/);
  assert.match(css, /\.dark \[data-chart=chart-themed-series\]\s*\{[^}]*--color-split:\s*#eeeeee;/);
});
