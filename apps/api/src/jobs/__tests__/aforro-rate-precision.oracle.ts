/**
 * This oracle owns the savings certificate rates that the monthly IGCP sync stores: the basis points
 * `handleCertificadoAforroRateSyncAutoJob` writes for each series.
 *
 * ```ts
 * handleCertificadoAforroRateSyncAutoJob(job, { fetch, now, store })
 * // → { D: 347.4, E: 347.4, F: 247.4 } when IGCP announces `2,474`%: not 247
 * handleCertificadoAforroRateSyncAutoJob(job, { fetch, now, store })
 * // → { D: 321.5, E: 321.5, F: 221.5 } when IGCP announces `2,215`%
 * handleCertificadoAforroRateSyncAutoJob(job, { fetch, now, store })
 * // → { D: 350, E: 350, F: 250 } when IGCP announces `2,500`%
 * ```
 *
 * IGCP announces the Series F annual rate to three decimals of a percent. A successful sync
 * stores it at that precision, plus the single percentage-point difference for Series D and E
 * when their rates agree with the official Euribor figure.
 *
 * The law:
 *
 * - The published precision. For every matching published rate in this scenario, the worker stores Series F
 *   at the exact published precision and Series D and E at that rate plus one percentage point. Decision
 *   by nip10 (GitHub nip10), 2026-12-09: preserve all three published decimals.
 *
 * Limits. One current month whose announcement and Euribor figure match, with a Series F rate from zero
 * to its cap.
 */

import { differs, oracleProperty, pass } from '@tanstack/oracles';
import fc from 'fast-check';

import { pgBossJob } from '@app/__tests__/__helpers__/pgboss-job';

import { handleCertificadoAforroRateSyncAutoJob, IGCP_EURIBOR_URL, type RateSyncStore } from '../certificado-aforro-rate-sync.worker';

const PRESERVES_RATE = 'a successful IGCP sync preserves the published precision';
const MONTH = '2026-08-01';
const now = () => new Date(Date.UTC(2026, 7, 17));
const assetKeys: Record<string, number> = { 'CA-SERIE-D': 1, 'CA-SERIE-E': 2, 'CA-SERIE-F': 3 };

interface StoredRate { baseRateBps: number; effectiveMonth: string; financialAssetKey: number }

function announcement(tenths: number): string {
  const percent = (tenths / 1000).toFixed(3).replace('.', ',');
  return `<h1>Taxas de Juro dos Certificados de Aforro das Séries A, B, D, E e F em agosto de 2026</h1>
    <p>A taxa de juro bruta para novas subscrições de Certificados de Aforro, Série F, em agosto de 2026 foi fixada em ${percent}%.</p>`;
}

oracleProperty<number, StoredRate[]>({
  calibrations: [
    {
      corrupt: (trace) => trace.map((o) => o.checkpoint === 'stored rates' ? {
        ...o,
        value: [347, 347, 247].map((baseRateBps, index) => ({ baseRateBps, effectiveMonth: MONTH, financialAssetKey: index + 1 })),
      } : o),
      history: { constructed: 'published August rate' },
      law: PRESERVES_RATE,
      name: 'stores only whole basis points',
    },
  ],
  check: (_h, observations, expected) => differs('stored rates', PRESERVES_RATE, observations.find((o) => o.checkpoint === 'stored rates')?.value, expected) ?? pass,
  driver: async (tenths, observe) => {
    const stored: StoredRate[] = [];
    const store: RateSyncStore = {
      findFinancialAssetKey: (symbol) => Promise.resolve(assetKeys[symbol]),
      findRatePeriod: () => Promise.resolve(undefined),
      findSyncedMonths: () => Promise.resolve(Array.from({ length: 13 }, (_, index) =>
        new Date(Date.UTC(2025, 7 + index, 1)).toISOString().slice(0, 10))),
      upsertRatePeriod: (row) => {
        stored.push(row);
        return Promise.resolve();
      },
    };
    const fetchImpl: typeof fetch = (input) => {
      const url = String(input);
      if (url === IGCP_EURIBOR_URL) {
        const body = JSON.stringify({ data: [{ attributes: { field_e3: (tenths / 100_000).toFixed(5), field_month: MONTH } }] });
        return Promise.resolve(new Response(body));
      }
      if (url.includes('/noticias?')) return Promise.resolve(new Response('<div class="view-content row"></div>'));
      return Promise.resolve(new Response(announcement(tenths)));
    };
    try {
      await handleCertificadoAforroRateSyncAutoJob(pgBossJob({}), { fetch: fetchImpl, now, store });
      observe('stored rates', stored.sort((a, b) => a.financialAssetKey - b.financialAssetKey));
    } catch (error) {
      observe('stored rates', { threw: String(error) });
    }
  },
  histories: {
    arbitrary: fc.integer({ max: 2500, min: 0 }),
    constructed: [
      { build: () => 2474, enters: ['fractional basis point'], name: 'published August rate' },
      { build: () => 2215, enters: ['fractional basis point'], name: 'a half basis point stays exact' },
      { build: () => 2500, enters: ['whole basis point'], name: 'already a whole basis point' },
    ],
    fixedSeeds: [1, 2, 3],
    runs: 16,
    states: ['fractional basis point', 'whole basis point'],
  },
  id: 'IGCP rate ingestion preserves the published precision',
  law: {
    authority: 'Decision by nip10 (GitHub nip10), 2026-12-09: preserve all three published decimals. IGCP Series F rate announcements and Series D and E term sheets supply the rate and the one percentage-point offset.',
    limits: 'One current month with matching IGCP Euribor and announcement figures, a complete previous history and a Series F base rate between zero and its cap.',
    statement: 'For every matching published rate in this scenario, the worker stores Series F at the exact published precision and Series D and E at that rate plus one percentage point.',
  },
  model: (tenths) => [
    { baseRateBps: (tenths + 1000) / 10, effectiveMonth: MONTH, financialAssetKey: 1 },
    { baseRateBps: (tenths + 1000) / 10, effectiveMonth: MONTH, financialAssetKey: 2 },
    { baseRateBps: tenths / 10, effectiveMonth: MONTH, financialAssetKey: 3 },
  ],
  owns: ['src/jobs/certificado-aforro-rate-sync.worker.ts#tenthBpsToBps'],
  reached: (tenths) => [tenths % 10 === 0 ? 'whole basis point' : 'fractional basis point'],
});
