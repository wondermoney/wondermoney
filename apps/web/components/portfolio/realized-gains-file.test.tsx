// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, expect, test, vi } from "vitest";

import type { RealizedDisposal } from "@/lib/api/portfolio/useRealizedGains";

import deCommon from "../../messages/de/common.json";
import enCommon from "../../messages/en/common.json";
import enReports from "../../messages/en/reports.json";
import esCommon from "../../messages/es/common.json";
import frCommon from "../../messages/fr/common.json";
import itCommon from "../../messages/it/common.json";
import ptCommon from "../../messages/pt/common.json";
import PortfolioRealizedGains from "./PortfolioRealizedGains";

const disposals: RealizedDisposal[] = [
  {
    costBasis: 400,
    currencyCode: "EUR",
    date: "2026-03-02T00:00:00.000Z",
    financialAssetKey: 1,
    financialAssetName: "Example, Inc.",
    holdingPeriodStart: "2024-01-15T00:00:00.000Z",
    portfolioKey: 3,
    portfolioName: "Broker",
    proceeds: 540.125,
    quantity: 0.0000001,
    realizedGain: 140.125,
    symbol: "EXMPL",
    transactionKey: 1,
  },
  {
    costBasis: null,
    currencyCode: "JPY",
    date: "2025-11-03T00:00:00.000Z",
    financialAssetKey: 1,
    financialAssetName: "Example, Inc.",
    holdingPeriodStart: null,
    portfolioKey: 3,
    portfolioName: "@home",
    proceeds: 3250.5,
    quantity: 0.0000001,
    realizedGain: null,
    symbol: "=1+1",
    transactionKey: 2,
  },
];

vi.mock("@/lib/api/portfolio/useRealizedGains", () => ({
  default: () => {
    const totals = { costBasis: 0, proceeds: 0, realizedGain: 0, sales: 2 };
    return {
      data: { byYear: [{ year: 2026, ...totals }], currencyCode: "EUR", disposals, totals, year: null },
    };
  },
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const bytesOf = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      resolve(new TextDecoder("utf-8", { ignoreBOM: true }).decode(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });

// `apps/mobile/src/features/portfolios/realized-gains-export.test.tsx` expects the same lines of the
// mobile app's file: the columns are translated in each app, and the file must be the same in both.
test.each([
  ["en", enCommon, "Date,Portfolio,Asset,Name,Quantity,Proceeds,Cost basis,Realized gain,Currency,Held since"],
  ["pt", ptCommon, "Data,Portefólio,Ativo,Nome,Quantidade,Valor da venda,Custo de aquisição,Ganho realizado,Moeda,Detido desde"],
  ["es", esCommon, "Fecha,Cartera,Activo,Nombre,Cantidad,Importe de la venta,Coste de adquisición,Ganancia realizada,Moneda,En cartera desde"],
  ["it", itCommon, "Data,Portafoglio,Titolo,Nome,Quantità,Ricavato,Prezzo di carico,Plusvalenza realizzata,Valuta,Detenuto dal"],
  ["fr", frCommon, "Date,Portefeuille,Actif,Nom,Quantité,Produit de la vente,Prix de revient,Plus ou moins-value réalisée,Devise,Détenu depuis"],
  ["de", deCommon, "Datum,Portfolio,Wertpapier,Name,Anzahl,Verkaufserlös,Einstandswert,Realisierter Gewinn,Währung,Gehalten seit"],
])("the file is the one the mobile app shares (%s)", async (locale, common, header) => {
  const blobs: Blob[] = [];
  let name = "";
  vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
    blobs.push(blob as Blob);
    return "blob:realized-gains";
  });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    name = this.download;
  });
  render(
    <NextIntlClientProvider locale={locale} messages={{ ...common, reports: enReports.reports }}>
      <PortfolioRealizedGains portfolioId={3} />
    </NextIntlClientProvider>,
  );

  await userEvent.click(screen.getByRole("button", { name: enReports.reports.export.csv }));
  await waitFor(() => expect(blobs).toHaveLength(1));

  expect(name).toBe("realized-gains-all-years.csv");
  expect(await bytesOf(blobs[0]!)).toBe(
    [
      `\uFEFF${header}`,
      '2026-03-02,Broker,EXMPL,"Example, Inc.",0.0000001,540.13,400.00,140.13,EUR,2024-01-15',
      "2025-11-03,'@home,'=1+1,\"Example, Inc.\",0.0000001,3251,,,JPY,",
    ].join("\n"),
  );
});
