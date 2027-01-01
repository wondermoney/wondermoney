import { describe, expect, it } from 'vitest';
import { csvFileText } from '../lib/csv-escape';
import {
  realizedGainsCsvColumns,
  type RealizedGainsCsvLabels,
  realizedGainsCsvName,
  realizedGainsCsvRows,
  type RealizedGainsCsvSale,
} from '../lib/realized-gains-csv';

const labels: RealizedGainsCsvLabels = {
  asset: 'Ativo',
  costBasis: 'Custo de aquisição',
  currency: 'Moeda',
  date: 'Data',
  heldSince: 'Detido desde',
  name: 'Nome',
  portfolio: 'Portefólio',
  proceeds: 'Valor da venda',
  quantity: 'Quantidade',
  realizedGain: 'Ganho realizado',
};

const sale: RealizedGainsCsvSale = {
  costBasis: 600,
  currencyCode: 'EUR',
  date: '2026-03-10T00:00:00.000Z',
  financialAssetName: 'Example, "Equity" Fund',
  holdingPeriodStart: '2025-01-10T00:00:00.000Z',
  portfolioName: 'Ações',
  proceeds: 540.125,
  quantity: 0.00000012,
  realizedGain: -59.875,
  symbol: 'EXMPL',
};

/** The file as the web app and the mobile app both write it. */
const file = (sales: RealizedGainsCsvSale[]) =>
  csvFileText(realizedGainsCsvRows(sales, labels), realizedGainsCsvColumns(labels));

const HEADER =
  '\uFEFFData,Portefólio,Ativo,Nome,Quantidade,Valor da venda,Custo de aquisição,Ganho realizado,Moeda,Detido desde';

describe('the file of realized gains', () => {
  // The bytes the web app downloaded before the mobile app offered the file. A person may have a
  // spreadsheet built on them, so a change here changes a file people already use.
  it('is a BOM, the headers and one line per sale in the order given', () => {
    expect(
      file([
        sale,
        {
          ...sale,
          costBasis: null,
          currencyCode: null,
          date: '2025-12-31T23:30:00.000Z',
          holdingPeriodStart: null,
          portfolioName: '=1+1',
          proceeds: 1234567.5,
          quantity: 1500,
          realizedGain: null,
          symbol: '@SUM(1+1)',
        },
        { ...sale, currencyCode: 'JPY', financialAssetName: '-cmd', proceeds: 3250.5, realizedGain: -0.4 },
      ]),
    ).toBe(
      [
        HEADER,
        '2026-03-10,Ações,EXMPL,"Example, ""Equity"" Fund",0.00000012,540.13,600.00,-59.88,EUR,2025-01-10',
        "2025-12-31,'=1+1,'@SUM(1+1),\"Example, \"\"Equity\"\" Fund\",1500,1234567.50,,,,",
        "2026-03-10,Ações,EXMPL,'-cmd,0.00000012,3251,600,0,JPY,2025-01-10",
      ].join('\n'),
    );
  });

  it('is only the headers without a sale', () => {
    expect(file([])).toBe(HEADER);
  });

  it('is named after its year, or after every year', () => {
    expect(realizedGainsCsvName(2025)).toBe('realized-gains-2025');
    expect(realizedGainsCsvName(null)).toBe('realized-gains-all-years');
  });
});
