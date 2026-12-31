// @vitest-environment jsdom
/**
 * The introduction tours are in the reader's language, and their example amounts in the
 * reader's currency at a believable size, like the empty pages' (`useSampleMoney`).
 */
import assert from "node:assert/strict";

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeAll, beforeEach, test, vi } from "vitest";

import { setAnalyticsCaptureContext } from "@/lib/analytics/capture-lifecycle";
import { setAnalyticsConsent } from "@/lib/analytics/consent";

import deBudget from "../../messages/de/budget.json";
import deCategories from "../../messages/de/categories.json";
import deCommon from "../../messages/de/common.json";
import deOnboarding from "../../messages/de/onboarding.json";
import enBudget from "../../messages/en/budget.json";
import enCategories from "../../messages/en/categories.json";
import enCommon from "../../messages/en/common.json";
import enOnboarding from "../../messages/en/onboarding.json";
import esBudget from "../../messages/es/budget.json";
import esCategories from "../../messages/es/categories.json";
import esCommon from "../../messages/es/common.json";
import esOnboarding from "../../messages/es/onboarding.json";
import frBudget from "../../messages/fr/budget.json";
import frCategories from "../../messages/fr/categories.json";
import frCommon from "../../messages/fr/common.json";
import frOnboarding from "../../messages/fr/onboarding.json";
import itBudget from "../../messages/it/budget.json";
import itCategories from "../../messages/it/categories.json";
import itCommon from "../../messages/it/common.json";
import itOnboarding from "../../messages/it/onboarding.json";
import ptBudget from "../../messages/pt/budget.json";
import ptCategories from "../../messages/pt/categories.json";
import ptCommon from "../../messages/pt/common.json";
import ptOnboarding from "../../messages/pt/onboarding.json";
import { AccountsOnboarding } from "./AccountsOnboarding";
import { AccountsTransactionsOnboarding } from "./AccountsTransactionsOnboarding";
import { BudgetsMonthlyViewOnboarding } from "./BudgetsMonthlyViewOnboarding";
import { BudgetsYearlyViewOnboarding } from "./BudgetsYearlyViewOnboarding";
import { OnboardingCarousel } from "./OnboardingCarousel";

const h = vi.hoisted(() => ({
  capture: vi.fn(),
  save: vi.fn(),
  unseen: false,
  configured: true,
  user: "member",
  demo: false,
  scope: "first",
  accounts: { data: undefined, isPending: true } as {
    data: { accounts: never[]; currencyCode?: string } | undefined;
    isPending: boolean;
  },
}));
vi.mock("@/lib/api/account/useAccounts", () => ({ default: () => h.accounts }));
vi.mock("@/lib/api/user/useOnboarding", () => ({
  default: () => ({ data: { onboarding: [{ step: 2, done: !h.unseen }] } }),
}));
vi.mock("@/lib/api/user/useUpdateOnboarding", () => ({
  default: () => ({ mutate: h.save }),
}));
vi.mock("@/lib/auth/user-context", () => ({ useUser: () => ({ id: h.user }) }));

vi.mock("posthog-js", () => ({
  default: { __loaded: true, capture: h.capture },
}));
vi.mock("@/lib/utils/analytics-enabled", () => ({
  isAnalyticsEnabled: () => h.configured,
}));
vi.mock("@/lib/api/user/useProfile", () => ({
  default: () => ({
    isSuccess: true,
    data: { demo: h.demo, reviewScope: h.scope },
  }),
}));

const locales = {
  en: { ...enCommon, ...enBudget, ...enCategories, ...enOnboarding },
  pt: { ...ptCommon, ...ptBudget, ...ptCategories, ...ptOnboarding },
  es: { ...esCommon, ...esBudget, ...esCategories, ...esOnboarding },
  it: { ...itCommon, ...itBudget, ...itCategories, ...itOnboarding },
  fr: { ...frCommon, ...frBudget, ...frCategories, ...frOnboarding },
  de: { ...deCommon, ...deBudget, ...deCategories, ...deOnboarding },
};
type Locale = keyof typeof locales;

const tours = {
  accounts: AccountsOnboarding,
  transactions: AccountsTransactionsOnboarding,
  "budgets-monthly": BudgetsMonthlyViewOnboarding,
  "budgets-yearly": BudgetsYearlyViewOnboarding,
};
type Tour = keyof typeof tours;
const tourNames = Object.keys(tours) as Tour[];

beforeAll(() => {
  const observer = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  globalThis.ResizeObserver ??= observer;
  globalThis.IntersectionObserver ??=
    observer as unknown as typeof IntersectionObserver;
  window.matchMedia = ((media: string) => ({
    addEventListener() {},
    addListener() {},
    matches: true,
    media,
    removeEventListener() {},
    removeListener() {},
  })) as unknown as typeof window.matchMedia;
});

const keeps = (currencyCode?: string) => {
  h.accounts = { data: { accounts: [], currencyCode }, isPending: false };
};
beforeEach(() => {
  // Only the date: the tour's own timers stay real.
  vi.useFakeTimers({ now: new Date(2026, 8, 20, 12), toFake: ["Date"] });
  keeps("USD");
  setAnalyticsCaptureContext(h.user, "ready");
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
  setAnalyticsCaptureContext(undefined, "suppressed");
  h.save.mockClear();
  h.capture.mockClear();
  h.user = "member";
  h.demo = h.unseen = false;
  h.scope = "first";
  h.configured = true;
});

/** Every text of a tour, one entry per element that holds text. */
function textsOf(tour: Tour, locale: Locale) {
  const Component = tours[tour];
  const missing: string[] = [];
  render(
    <NextIntlClientProvider
      locale={locale}
      messages={locales[locale] as typeof locales.en}
      onError={(error) => missing.push(error.message)}
    >
      <Component />
    </NextIntlClientProvider>,
  );
  fireEvent.click(
    screen.getByRole("button", {
      name: locales[locale].onboarding[tour].triggerLabel,
    }),
  );
  const dialog = screen.getByRole("dialog");
  const texts: string[] = [];
  const walker = document.createTreeWalker(dialog, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const text = (walker.currentNode.textContent ?? "")
      .replaceAll("\u00A0", " ")
      .trim();
    if (text) texts.push(text);
  }
  cleanup();
  assert.deepEqual(missing, []);
  return texts;
}

/** Words of three letters or more: figures and currency codes aside. */
const words = (texts: string[]) =>
  texts.filter((text) => /\p{L}{3}/u.test(text));

for (const tour of tourNames) {
  for (const locale of ["pt", "es", "it", "fr", "de"] as const) {
    test(`the ${tour} tour has no English text in ${locale}`, () => {
      const english = new Set(words(textsOf(tour, "en")));
      // Bank names, words and a month both languages share.
      const shared = new Set(
        ["Banco BPI", "Revolut", "ActivoBank", "Total"].concat(
          locale === "pt" ? [] : ["Taxi"],
          locale === "fr" ? ["Date"] : [],
          locale === "de" ? ["September 2026"] : [],
        ),
      );

      assert.deepEqual(
        words(textsOf(tour, locale)).filter(
          (text) => english.has(text) && !shared.has(text),
        ),
        [],
      );
    });
  }

  test(`the ${tour} tour's amounts are in the reader's currency`, () => {
    const dollars = textsOf(tour, "en").join(" ");
    assert.match(dollars, /\$\d/);
    assert.doesNotMatch(dollars, /€/);

    keeps("JPY");
    const yen = textsOf(tour, "en").join(" ");
    assert.match(yen, /¥\d{2,3},\d{3}/);
    assert.doesNotMatch(yen, /[€$]|¥[\d,]+\.\d/);
  });

  test(`the ${tour} tour shows no currency before the reader's is known`, () => {
    h.accounts = { data: undefined, isPending: true };
    assert.doesNotMatch(textsOf(tour, "en").join(" "), /[€$¥]/);
  });

  test(`the ${tour} tour says its figures are an example`, () => {
    assert.ok(textsOf(tour, "pt").includes(ptCommon.preview));
  });
}

function mountTour(tour: Tour = "accounts") {
  let intersect = (_visible: boolean) => {};
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(
        private callback: (entries: { isIntersecting: boolean }[]) => void,
      ) {}
      observe(node: HTMLElement) {
        // Ignore Embla's own slide observations.
        if (node.getAttribute("aria-roledescription") !== "slide") {
          intersect = (isIntersecting) => this.callback([{ isIntersecting }]);
        }
      }
      disconnect() {}
      unobserve() {}
    },
  );
  const Component = tours[tour];
  const tree = () => (
    <NextIntlClientProvider locale="en" messages={locales.en}>
      <Component />
    </NextIntlClientProvider>
  );
  const view = render(tree());
  return {
    show: () => intersect(true),
    rerender: () => view.rerender(tree()),
    open: () =>
      fireEvent.click(
        screen.getByRole("button", {
          name: locales.en.onboarding[tour].triggerLabel,
        }),
      ),
    dismiss: () =>
      fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" }),
  };
}

function events() {
  return h.capture.mock.calls.map(([event, props]) => [event, props]);
}

function expected(feature: string, ...actions: string[]) {
  return actions.map((action) => [
    "in_app_nudge_interacted",
    { nudge: "page_tour", feature, action },
  ]);
}

for (const [tour, feature] of [
  ["accounts", "accounts"],
  ["transactions", "transactions"],
  ["budgets-monthly", "budget_month"],
  ["budgets-yearly", "budget_year"],
] as const) {
  test(`${tour} measures one visible opening, dismissal and a fresh reopening`, () => {
    const view = mountTour(tour);
    view.open();
    assert.equal(h.save.mock.calls.length, 1);
    assert.deepEqual(events(), []);
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    view.show();
    assert.deepEqual(events(), []);
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event("visibilitychange"));
    view.rerender();
    view.show();
    assert.deepEqual(events(), expected(feature, "shown"));
    view.dismiss();
    view.show();
    view.open();
    view.show();
    assert.deepEqual(
      events(),
      expected(feature, "shown", "dismissed", "shown"),
    );
  });
}

test("automatic opening persists seen before any Next or final button", () => {
  vi.useFakeTimers();
  h.unseen = true;
  const view = mountTour();
  act(() => vi.advanceTimersByTime(999));
  assert.equal(screen.queryByRole("dialog"), null);
  act(() => vi.advanceTimersByTime(1));
  assert.ok(screen.getByRole("dialog"));
  view.show();
  assert.equal(h.save.mock.calls.length, 1);
  assert.deepEqual(events(), expected("accounts", "shown"));
});

test("Next advances, reaching the last slide alone is not completion, and Got it closes once", () => {
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(320);
  vi.spyOn(HTMLElement.prototype, "offsetLeft", "get").mockImplementation(
    function (this: HTMLElement) {
      return this.getAttribute("aria-roledescription") === "slide"
        ? Array.from(this.parentElement!.children).indexOf(this) * 320
        : 0;
    },
  );
  const view = mountTour();
  view.open();
  view.show();
  for (let i = 0; i < 2; i++)
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
  assert.deepEqual(
    events(),
    expected("accounts", "shown", "clicked", "clicked"),
  );
  fireEvent.click(screen.getByRole("button", { name: "Got it" }));
  assert.equal(screen.queryByRole("dialog"), null);
  assert.deepEqual(
    events(),
    expected("accounts", "shown", "clicked", "clicked", "completed"),
  );
  assert.equal(h.save.mock.calls.length, 1);
});

for (const reason of ["demo", "disabled instance", "opt-out", "objection"]) {
  test(`tour works silently for ${reason}`, () => {
    if (reason === "demo") h.demo = true;
    if (reason === "disabled instance") h.configured = false;
    if (reason === "opt-out") setAnalyticsConsent("denied");
    if (reason === "objection")
      setAnalyticsCaptureContext(h.user, "suppressed");
    const view = mountTour();
    view.open();
    view.show();
    view.dismiss();
    assert.equal(h.save.mock.calls.length, 1);
    assert.deepEqual(events(), []);
  });
}

for (const change of ["user", "scope"] as const) {
  test(`an open tour cannot carry actions across a ${change} change`, () => {
    const view = mountTour();
    view.open();
    view.show();
    h[change] = "second";
    view.rerender();
    view.show();
    view.dismiss();
    assert.deepEqual(events(), expected("accounts", "shown"));
  });
}

test("only the final action completes a tour", () => {
  // Give Embla two distinct slide positions in jsdom, which has no layout.
  const width = vi
    .spyOn(HTMLElement.prototype, "offsetWidth", "get")
    .mockReturnValue(320);
  const left = vi
    .spyOn(HTMLElement.prototype, "offsetLeft", "get")
    .mockImplementation(function (this: HTMLElement) {
      return this.getAttribute("aria-roledescription") === "slide" &&
        this.previousElementSibling
        ? 320
        : 0;
    });
  try {
    const complete = vi.fn();
    render(
      <NextIntlClientProvider locale="en" messages={locales.en}>
        <OnboardingCarousel
          slides={[
            { preview: null, content: "A" },
            { preview: null, content: "B" },
          ]}
          onComplete={complete}
          nextLabel="Next"
          completeLabel="Finish"
        />
      </NextIntlClientProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    assert.equal(complete.mock.calls.length, 0);
    fireEvent.click(screen.getByRole("button", { name: "Finish" }));
    assert.equal(complete.mock.calls.length, 1);
  } finally {
    left.mockRestore();
    width.mockRestore();
  }
});

test("each slide's button says which slide it opens", () => {
  render(
    <NextIntlClientProvider
      locale="pt"
      messages={locales.pt as unknown as typeof locales.en}
    >
      <OnboardingCarousel
        slides={[{ preview: null, content: "" }]}
        onComplete={() => {}}
        nextLabel=""
        completeLabel=""
      />
    </NextIntlClientProvider>,
  );
  const button = screen.getByRole("button", { name: "Diapositivo 1 de 1" });
  assert.equal(button.getAttribute("aria-current"), "true");
  // 44 by 44 pixels to tap, around a small dot.
  assert.ok(button.classList.contains("size-11"));
  assert.ok(button.querySelector(".h-2"));
});

test("dates are today's, written the reader's way", () => {
  assert.ok(textsOf("budgets-monthly", "pt").includes("setembro 2026"));
  assert.match(textsOf("transactions", "es").join(" "), /19 sept/);
  assert.match(textsOf("transactions", "en").join(" "), /Sep 19/);
});

test("what is left of a sample budget is its plan less what was spent", () => {
  const month = textsOf("budgets-monthly", "en").join(" ");
  for (const amount of ["$2,200", "$1,675", "$525"])
    assert.ok(month.includes(amount), `${amount} in ${month}`);

  const year = textsOf("budgets-yearly", "en").join(" ");
  // Income, the plan, and what the plan leaves of it.
  for (const amount of ["$36,000", "$27,600", "$8,400"])
    assert.ok(year.includes(amount), `${amount} in ${year}`);
});

test("the sample year has as many months of spending as the year so far", () => {
  vi.setSystemTime(new Date(2027, 0, 5, 12));
  const january = textsOf("budgets-monthly", "en").join(" ");
  assert.doesNotMatch(january, /\$15,075/);
  assert.match(january, /\$24,725/);
  vi.setSystemTime(new Date(2027, 11, 20, 12));
  const december = textsOf("budgets-monthly", "en").join(" ");
  assert.match(december, /\$20,100/);
  assert.match(december, /\$6,300/);
});
