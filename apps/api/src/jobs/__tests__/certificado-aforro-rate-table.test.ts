import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { extractPdfTextLayer, parseGrossRatesFromTableText } from '@app/__tests__/__helpers__/igcp-rate-table';
import { CERTIFICADO_AFORRO_RATE_HISTORY } from '@app/database/constants/certificado-aforro-reference-data';
import {
  EURIBOR_FIRST_MONTH,
  expectedBaseRateTenthBps,
  parseEuriborPage,
  tenthBpsToBps,
} from '@app/jobs/certificado-aforro-rate-sync.worker';

import { EURIBOR_JSON_2026_11_30 } from './fixtures/igcp-euribor';

/*
 * The base-rate history every instance is seeded with, checked against IGCP's own publications:
 * its Série D rate tables, and the monthly Euribor figures its rate simulator reads.
 */

const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');

/**
 * IGCP's Série D rate tables:
 * - `igcp-taxa-anual-D-agosto-2026.pdf`, linked from the August 2026 announcement
 *   (`sites/default/files/2026-07/Taxa_Anual_D%2BPP.pdf`, downloaded 2026-08-24), the last IGCP
 *   published;
 * - `igcp-taxa-anual-D-novembro-2024.pdf` (`sites/default/files/2024-11/Taxa_Anual_Serie%20D_PP.pdf`,
 *   downloaded 2026-11-30), the source of the two months Série E's history lacks.
 */
async function tableText(file: string): Promise<string> {
  return extractPdfTextLayer(await readFile(path.join(FIXTURES, file)));
}

const AUGUST_2026 = new Date(Date.UTC(2026, 7, 1));

describe("IGCP's Série D rate table", () => {
  it('has a readable text layer, accents included', async () => {
    const text = await tableText('igcp-taxa-anual-D-agosto-2026.pdf');

    expect(text).toContain('SÉRIE D');
    // Accents must survive — the month names the row filter keys on depend on it.
    expect(text).toContain('Prémio de Permanência');
    expect(text).toContain('trimestre corrente de contagem de juros');
  });

  it("keeps only the rows whose quarter began in the month, from the table's three vintages", async () => {
    const text = await tableText('igcp-taxa-anual-D-agosto-2026.pdf');

    expect(parseGrossRatesFromTableText(text, AUGUST_2026)).toEqual({ matched: [4474, 4474], totalRows: 6 });
    expect(parseGrossRatesFromTableText(text, new Date(Date.UTC(2026, 5, 1))).matched).toEqual([4215, 4215]);
    // A month the table predates matches nothing, rather than a stale row.
    expect(parseGrossRatesFromTableText(text, new Date(Date.UTC(2026, 8, 1))).matched).toEqual([]);
  });

  it('returns no rows for text that is not a rate table', () => {
    expect(parseGrossRatesFromTableText('', AUGUST_2026)).toEqual({ matched: [], totalRows: 0 });
    expect(parseGrossRatesFromTableText('Taxa de Juro Anual', AUGUST_2026)).toEqual({ matched: [], totalRows: 0 });
  });
});

/**
 * Every cohort still in IGCP's Série D tables was subscribed in 2015-2017, so it is past year 5 and
 * earns the 1,0% premium: the gross rate less 100 bps is the base rate seeded for that month.
 */
describe('the seeded Série D rate history', () => {
  const seeded = new Map((CERTIFICADO_AFORRO_RATE_HISTORY['CA-SERIE-D'] ?? []).map((period) => [period.effectiveMonth, period.baseRateBps]));

  it.each([
    ['igcp-taxa-anual-D-novembro-2024.pdf', ['2024-09-01', '2024-10-01', '2024-11-01']],
    ['igcp-taxa-anual-D-agosto-2026.pdf', ['2026-06-01', '2026-07-01', '2026-08-01']],
  ])('agrees with IGCP\'s Série D table %s', async (file, months) => {
    const text = await tableText(file);

    for (const month of months) {
      const { matched } = parseGrossRatesFromTableText(text, new Date(`${month}T00:00:00Z`));
      expect(matched.length).toBeGreaterThan(0);
      for (const grossTenthBps of matched) expect(tenthBpsToBps(grossTenthBps - 1000)).toBe(seeded.get(month));
    }
  });
});

/**
 * From March 2026, the first month IGCP's Euribor figures cover, every seeded D, E and F rate must
 * be what the series' legal formula gives on IGCP's E3 for the month.
 */
describe("the seeded rate history against IGCP's Euribor figures", () => {
  const { figures } = parseEuriborPage(EURIBOR_JSON_2026_11_30);

  it.each(['CA-SERIE-D', 'CA-SERIE-E', 'CA-SERIE-F'] as const)('agrees for %s', (symbol) => {
    const covered = (CERTIFICADO_AFORRO_RATE_HISTORY[symbol] ?? []).filter(({ effectiveMonth }) => effectiveMonth >= EURIBOR_FIRST_MONTH);

    // March to August 2026 at least, so the check cannot pass on an empty list.
    expect(covered.length).toBeGreaterThanOrEqual(6);
    for (const { baseRateBps, effectiveMonth } of covered) {
      const e3 = figures.get(effectiveMonth);
      expect({ e3Known: e3 !== undefined, effectiveMonth }).toEqual({ e3Known: true, effectiveMonth });
      expect({ baseRateBps: tenthBpsToBps(expectedBaseRateTenthBps(symbol, e3 ?? Number.NaN)), effectiveMonth }).toEqual({ baseRateBps, effectiveMonth });
    }
  });
});
