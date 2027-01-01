// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, test, vi } from "vitest";

import de from "../../messages/de/common.json";
import en from "../../messages/en/common.json";
import es from "../../messages/es/common.json";
import fr from "../../messages/fr/common.json";
import it from "../../messages/it/common.json";
import pt from "../../messages/pt/common.json";
import HoldingAnalystRatings from "./HoldingAnalystRatings";

vi.mock("@/lib/api/financial-markets/useTickerInfo", () => ({
  default: () => ({ data: undefined, isError: false, isLoading: false }),
}));
vi.mock("@/lib/api/portfolio/useHoldingAnalyst", () => ({
  default: () => ({
    data: {
      priceTarget: null,
      recommendations: [
        {
          analystRatingsStrongBuy: 5,
          analystRatingsbuy: 4,
          analystRatingsHold: 3,
          analystRatingsSell: 2,
          analystRatingsStrongSell: 1,
        },
      ],
    },
    isLoading: false,
  }),
}));

afterEach(cleanup);

test.each([
  ["en", en, "Hold"],
  ["pt", pt, "Manter"],
  ["es", es, "Mantener"],
  ["it", it, "Mantenere"],
  ["fr", fr, "Conserver"],
  ["de", de, "Halten"],
])("names every analyst rating in %s", (locale, messages, hold) => {
  const onError = vi.fn();
  render(
    <NextIntlClientProvider
      locale={locale}
      messages={messages as typeof en}
      onError={onError}
    >
      <HoldingAnalystRatings symbol="AAPL" />
    </NextIntlClientProvider>,
  );

  assert.equal(screen.getByText(hold).nextElementSibling?.textContent, "3");
  assert.deepEqual(onError.mock.calls, []);
});
