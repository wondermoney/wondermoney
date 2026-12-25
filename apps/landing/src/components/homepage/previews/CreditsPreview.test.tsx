// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";

import type { Lang } from "@/lib/i18nLocale";
import { ReactTranslationsProvider } from "@/lib/reactTranslations";

import CreditsPreview from "./CreditsPreview";

afterEach(cleanup);

// Intl puts a no-break space (or a narrow one) before the percent sign and the euro sign.
const textIn = (locale: Lang) =>
	render(
		<ReactTranslationsProvider locale={locale}>
			<CreditsPreview size="hero" />
		</ReactTranslationsProvider>,
	).container.textContent?.replace(/[\u00a0\u202f]/g, " ");

describe("CreditsPreview", () => {
	it.each([
		["en", "Outstanding debt", "28% repaid", "Next payment 2 Jan"],
		["pt", "Dívida em aberto", "28% pago", "Próximo pagamento 2 jan."],
		["es", "Deuda pendiente", "28 % pagado", "Próximo pago 2 ene"],
		["fr", "Capital restant dû", "28 % remboursé", "Prochaine échéance 2 janv."],
		["de", "Restschuld", "28 % getilgt", "Nächste Rate 2. Jan"],
		["it", "Debito residuo", "28% rimborsato", "Prossima rata 2 gen"],
	] as const)("leads with the debt and how much is repaid, in %s", (locale, debt, repaid, next) => {
		const text = textIn(locale);

		expect(text).toContain(debt);
		expect(text).toContain(repaid);
		expect(text).toContain(next);
		// No key is left untranslated.
		expect(text).not.toContain("preview.credits");
	});

	it("shows totals that add up to the listed loans", () => {
		const text = textIn("en");

		// 142,500 + 8,200 + 12,300 + 1,847 owed, of 185,000 + 17,500 + 20,000 + 5,000 borrowed
		expect(text).toContain("€164,847");
		expect(text).toContain("€62,653 of €227,500");
		expect(text).toContain("€1,412");
	});
});
