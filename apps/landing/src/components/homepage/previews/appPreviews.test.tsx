// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import type { ReactNode } from "react";

import type { Lang } from "@/lib/i18nLocale";
import { ReactTranslationsProvider } from "@/lib/reactTranslations";

import BudgetsPreview from "./BudgetsPreview";
import GoalsPreview from "./GoalsPreview";
import PortfolioPreview from "./PortfolioPreview";

afterEach(cleanup);

// Intl puts a no-break space (or a narrow one) before the percent sign and the euro sign.
const textIn = (locale: Lang, preview: ReactNode) =>
	render(
		<ReactTranslationsProvider locale={locale}>{preview}</ReactTranslationsProvider>,
	).container.textContent?.replace(/[\u00a0\u202f]/g, " ");

describe("the budgets, goals and portfolio previews", () => {
	it.each([
		["en", "left to spend in January, 11 days to go", "Needed this month", "since you invested"],
		["pt", "por gastar em janeiro, faltam 11 dias", "Necessário este mês", "desde que investiste"],
		["es", "por gastar en enero, quedan 11 días", "Necesario este mes", "desde que invertiste"],
		["fr", "à dépenser en janvier, encore 11 jours", "Nécessaire ce mois-ci", "depuis que vous investissez"],
		["de", "im Januar noch verfügbar, noch 11 Tage", "Diesen Monat nötig", "seit Sie investieren"],
		["it", "da spendere a gennaio, mancano 11 giorni", "Necessario questo mese", "da quando hai investito"],
	] as const)("open as the app's pages do, in %s", (locale, budget, goal, portfolio) => {
		const text = textIn(
			locale,
			<>
				<BudgetsPreview />
				<GoalsPreview />
				<PortfolioPreview />
			</>,
		);

		expect(text).toContain(budget);
		expect(text).toContain(goal);
		expect(text).toContain(portfolio);
		// No key is left untranslated, and no placeholder unfilled.
		expect(text).not.toMatch(/preview\.|\{\{/);
	});

	it("shows a budget whose categories add up to what is left", () => {
		const text = textIn("en", <BudgetsPreview />);

		// 2,050 planned less 1,605 spent; 300 + 80 + 65 left by category
		for (const figure of ["€445", "€1,605", "€2,050", "78% of the plan spent", "65% of the month gone", "€300", "€80", "€65"])
			expect(text).toContain(figure);
	});

	it("totals the goals it lists, without the debt", () => {
		// 1,300 + 18,500 + 0 + 7,500 of 5,000 + 50,000 + 15,000 + 10,000
		const all = textIn("en", <GoalsPreview size="hero" />);
		for (const figure of ["€27,300", "€80,000", "34%", "€1,050", "€1,250", "Payoff by Apr 2029"])
			expect(all).toContain(figure);
		cleanup();

		const two = textIn("en", <GoalsPreview limit={2} />);
		for (const figure of ["€19,800", "€55,000", "36%", "€800", "€1,000"]) expect(two).toContain(figure);
	});

	it("shows a portfolio gain that adds up, one holding at a loss, as an example", () => {
		const text = textIn("en", <PortfolioPreview />);

		// 11,000 + 8,000 + 5,000; 1,000 + 400 - 200 not sold yet, and 300 from sales, on 25,000
		for (const figure of ["€24,000", "+€1,200", "+€300", "+€1,500 +6.0%", "-€200", "-3.8%", "Sample figures, not a forecast."])
			expect(text).toContain(figure);
	});
});
