// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildElectricityBudgetHandoff,
  buildIrsAnnualHandoffs,
  buildMortgageBudgetHandoff,
  buildNetSalaryBudgetHandoff,
  buildPersonalLoanBudgetHandoff,
  buildPorta65BudgetHandoff,
  buildPropertyTaxHandoffs,
} from "@/lib/calculatorHandoff";
import { createConsentDecision, writeConsentDecision } from "@/lib/consent";
import { SUPPORTED_LANGS, type Lang } from "@/lib/i18nLocale";
import { ReactTranslationsProvider } from "@/lib/reactTranslations";
import { getTranslations } from "@/lib/translations";

const pushGtmEvent = vi.fn();
vi.mock("@/lib/gtm", () => ({
  pushGtmEvent: (payload: unknown) => pushGtmEvent(payload),
  getPageType: () => "tools/test-calculator",
}));

const VISITOR_ID = "01938a6e-7c1f-7a3b-9d2e-4f5a6b7c8d9e";
const posthog = vi.hoisted(() => ({ visitorId: undefined as string | undefined }));
vi.mock("@/lib/posthog", () => ({ getPostHogVisitorId: () => posthog.visitorId }));

const { default: ResultSaveCard, RESULT_CARD_TOPICS } = await import("./ResultSaveCard");

const allowAnalytics = (analytics: boolean) =>
  writeConsentDecision(window.localStorage, createConsentDecision({ analytics, ads: false }));

afterEach(() => {
  cleanup();
  pushGtmEvent.mockClear();
  window.localStorage.clear();
  window.sessionStorage.clear();
  delete document.body.dataset.landingSource;
  posthog.visitorId = undefined;
});

const renderCard = (props: Parameters<typeof ResultSaveCard>[0], locale: Lang = "en") =>
  render(
    <ReactTranslationsProvider locale={locale}>
      <ResultSaveCard {...props} />
    </ReactTranslationsProvider>,
  );

/** The fields the form would send, as the browser builds them on submit. */
function submittedFields(form: HTMLFormElement): Record<string, string> {
  form.addEventListener("submit", (event) => event.preventDefault());
  fireEvent.submit(form);
  return Object.fromEntries(
    [...form.querySelectorAll<HTMLInputElement>("input")]
      .filter((input) => !input.disabled && input.name !== "payload")
      .map((input) => [input.name, input.value]),
  );
}

const budget = buildMortgageBudgetHandoff("en", { monthlyPayment: 1234.56, monthlyTotal: 1299.56 });
const { goal } = buildPropertyTaxHandoffs("en", { annualTax: 480, monthlyProvision: 40 });
const { goal: refund } = buildIrsAnnualHandoffs("en", {
  balanceCents: -50000,
  monthlyBalanceCents: -4167,
  annualRent: 0,
  annualHealth: 0,
  annualEducation: 0,
});

describe("ResultSaveCard without a handoff", () => {
  it("links to the app's signup in the page's language and records the click with the landing source", () => {
    document.body.dataset.landingSource = "toolDividendIncome";
    renderCard({ topic: "dividends" });

    expect(screen.getByText("Follow the dividends your portfolio pays you in WonderMoney.")).toBeTruthy();
    const link = screen.getByRole("link", { name: "Start free" });
    expect(link.getAttribute("href")).toBe("https://app.wonder.money/en/auth/signup");
    fireEvent.click(link);
    expect(pushGtmEvent).toHaveBeenCalledExactlyOnceWith({
      event: "cta_click",
      cta_position: "result",
      page_type: "tools/test-calculator",
      landing_source: "toolDividendIncome",
    });
  });

  it("sends German pages to the app in German", () => {
    renderCard({}, "de");
    expect(screen.getByRole("link").getAttribute("href")).toBe("https://app.wonder.money/de/auth/signup");
  });

  it("is what a tool shows when its result has nothing to carry", () => {
    renderCard({ topic: "loans", handoff: buildMortgageBudgetHandoff("en", { monthlyPayment: 0, monthlyTotal: 0 }) });
    expect(screen.getByText("Follow your loans and what is left to pay in WonderMoney.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Start free" })).toBeTruthy();
    expect(document.querySelector("form")).toBeNull();
  });
});

describe("ResultSaveCard with a handoff", () => {
  it("submits via POST with amounts only in the hidden form field, never in the URL or analytics", () => {
    const { container } = renderCard({ handoff: budget, topic: "loans" });

    // The label and the line follow from the handoff, whatever the topic.
    expect(screen.getByRole("button", { name: "Save it, free" })).toBeTruthy();
    expect(screen.getByText("Save this in a WonderMoney budget and see what is left each month.")).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();

    const form = container.querySelector("form")!;
    expect(form.getAttribute("method")).toBe("POST");
    expect(form.getAttribute("action")).toBe("https://app.wonder.money/api/calculator-handoff");

    const hidden = form.querySelector<HTMLInputElement>('input[type="hidden"][name="payload"]');
    const parsed = JSON.parse(hidden!.value);
    expect(parsed.source).toBe("toolMortgage");
    expect(parsed.items[0].amount).toBe(1234.56);

    submittedFields(form);
    expect(pushGtmEvent).toHaveBeenCalledExactlyOnceWith({
      event: "calculator_handoff_started",
      tool: "mortgage",
      target: "budget",
      page_type: "tools/test-calculator",
    });
    expect(JSON.stringify(pushGtmEvent.mock.calls)).not.toMatch(/1234|1299/);
  });

  it("names the goal when the figures become one", () => {
    renderCard({ handoff: goal });
    expect(screen.getByText("Save this as a goal in WonderMoney and follow it each month.")).toBeTruthy();
    expect(screen.getAllByRole("button")).toHaveLength(1);
  });

  it("offers a refund for when it arrives, not to follow each month", () => {
    renderCard({ handoff: refund });
    expect(screen.getByText("Save this refund as a goal in WonderMoney, ready for when it arrives.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save it, free" })).toBeTruthy();
  });

  it("names the electricity cost it puts in a budget, in the page's language, and keeps it out of analytics", () => {
    const { container } = renderCard({ handoff: buildElectricityBudgetHandoff("pt", 1047.83), topic: "electricity" }, "pt");
    expect(container.querySelector("p")?.textContent).toBe(
      "Põe 1047,83\u00a0€ por mês de eletricidade num orçamento no WonderMoney: o custo da oferta mais barata da lista.",
    );
    submittedFields(container.querySelector("form")!);
    expect(pushGtmEvent).toHaveBeenCalledExactlyOnceWith({
      event: "calculator_handoff_started",
      tool: "electricity_tariff_comparison",
      target: "budget",
      page_type: "tools/test-calculator",
    });
  });

  it("names the rent and the instalments it puts in a budget, and says which they are", () => {
    const line = (props: Parameters<typeof ResultSaveCard>[0]) => {
      const { container } = renderCard(props, "pt");
      const text = container.querySelector("p")?.textContent;
      cleanup();
      return text;
    };
    const rent = buildPorta65BudgetHandoff("pt", { outOfPocketCents: 54_000 });
    expect(line({ handoff: rent })).toBe(
      "Põe 540,00\u00a0€ por mês de renda num orçamento no WonderMoney: o que te fica por pagar com o apoio estimado.",
    );
    expect(line({ handoff: rent, variant: "rentWhole" })).toBe(
      "Põe 540,00\u00a0€ por mês de renda num orçamento no WonderMoney: a renda toda, sem apoio.",
    );
    expect(line({ handoff: buildPersonalLoanBudgetHandoff("pt", { monthlyPayment: 205.27 }) })).toBe(
      "Põe 205,27\u00a0€ por mês de crédito num orçamento no WonderMoney: a prestação do crédito acima.",
    );
  });

  it("sends the page's signup attribution with the handoff while analytics is on", () => {
    allowAnalytics(true);
    document.body.dataset.landingSource = "toolNetSalary";
    posthog.visitorId = VISITOR_ID;
    const handoff = buildNetSalaryBudgetHandoff("pt", { monthly: { netCents: 123456 }, allowancePayment: null });
    const { container } = renderCard({ handoff }, "pt");

    expect(submittedFields(container.querySelector("form")!)).toEqual({
      landing_source: "toolNetSalary",
      referrer_class: "direct",
      landing_visitor: VISITOR_ID,
    });
    expect(pushGtmEvent).toHaveBeenCalledExactlyOnceWith({
      event: "calculator_handoff_started",
      tool: "net_salary",
      target: "budget",
      page_type: "tools/test-calculator",
      landing_source: "toolNetSalary",
    });
  });

  it("sends no attribution while analytics is off", () => {
    allowAnalytics(false);
    document.body.dataset.landingSource = "toolNetSalary";
    posthog.visitorId = VISITOR_ID;
    const { container } = renderCard({ handoff: budget });
    expect(submittedFields(container.querySelector("form")!)).toEqual({});
  });
});

describe("the card's copy", () => {
  /** "Save", in each language: a card that carries nothing must not offer it. */
  const SAVE: Record<Lang, RegExp> = {
    en: /\bsave\b/i,
    pt: /guard/i,
    es: /gu[aá]rd/i,
    fr: /enregistr/i,
    de: /speicher/i,
    it: /\bsalv/i,
  };

  /** The lines that name their amount. */
  const NAMED = ["electricity", "electricityOwn", "investment", "rentAfterGrant", "rentWhole", "loanLowerPayment", "loan"];

  it.each(SUPPORTED_LANGS)("offers to save only a carried result, in %s", (locale) => {
    const t = getTranslations(locale);
    for (const topic of RESULT_CARD_TOPICS) {
      const line = t(`tools.resultCard.signup.${topic}`);
      expect(line, topic).toMatch(/WonderMoney/);
      expect(line, topic).not.toMatch(SAVE[locale]);
    }
    expect(t("global.mainCta")).not.toMatch(SAVE[locale]);
    expect(t("tools.resultCard.save.button")).toMatch(SAVE[locale]);
    for (const line of ["budget", "goal", "refund", ...NAMED]) {
      expect(t(`tools.resultCard.save.${line}`, { amount: "€47.83" }), line).toMatch(/WonderMoney/);
    }
    for (const line of NAMED) {
      expect(t(`tools.resultCard.save.${line}`, { amount: "€47.83" }), line).toContain("€47.83");
    }
  });

  it("is hidden in print, with or without a handoff", () => {
    for (const handoff of [null, budget]) {
      const { container } = renderCard({ handoff });
      expect(container.querySelector("[data-result-card]")?.classList.contains("print:hidden")).toBe(true);
      cleanup();
    }
  });
});
