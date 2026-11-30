import { beforeEach, describe, expect, it, vi } from 'vitest';

const sentry = vi.hoisted(() => ({ captureException: vi.fn(), captureMessage: vi.fn() }));
vi.mock('@sentry/node', () => sentry);
const logger = vi.hoisted(() => ({ debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() }));
vi.mock('@utils/logger', () => ({ default: logger }));

import { kyselyDouble } from '@app/__tests__/__helpers__/kysely-double';
import {
  buildAnnouncementListingUrl,
  buildAnnouncementUrl,
  findAnnouncementUrls,
  parseAnnouncementListing,
} from '@app/jobs/certificado-aforro-announcement';
import {
  CERTIFICADO_AFORRO_RATE_SYNC_CRON,
  CERTIFICADO_AFORRO_RATE_SYNC_QUEUE,
  ensureCertificadoAforroRateSyncQueue,
  scheduleCertificadoAforroRateSyncAutoJob,
} from '@app/jobs/certificado-aforro-rate-sync.queue';
import {
  ANNOUNCEMENT_OVERDUE_DAY,
  assertCapOffsetIdentity,
  BACKFILL_MONTHS,
  buildRateUpsertQuery,
  type CertificadoAforroRateSyncDeps,
  crossCheckGrossRates,
  extractPdfLink,
  extractSerieFRateTenthBps,
  handleCertificadoAforroRateSyncAutoJob,
  IGCP_RATES_PAGE_URL,
  type RateSyncStore,
  tenthBpsToBps,
} from '@app/jobs/certificado-aforro-rate-sync.worker';
import { CERTIFICADO_AFORRO_SERIES_CONSTANTS } from '@service/portfolio/certificado-aforro-calculation.service';

import { pgBossJob } from '../../__tests__/__helpers__/pgboss-job';

import { NEWS_LISTING_PAGE_0, NEWS_LISTING_PAGE_1, NEWS_LISTING_PAGE_2, OCTOBER_2026_ANNOUNCEMENT_HTML } from './fixtures/igcp-news';

/**
 * Verbatim excerpt of the real https://www.igcp.pt/pt/noticias/...-em-agosto-de-2026 page
 * (fetched live 2026-08-06), trimmed to the parts this worker reads.
 */
const AUGUST_2026_HTML = `
<h1 class="page-title">Taxas de Juro dos Certificados de Aforro das Séries A, B, D, E e F em agosto de 2026</h1>
<div class="content_body alignwide">
<p class="text-align-justify">A taxa de juro bruta para novas subscrições de Certificados de Aforro, Série F, em agosto de 2026 foi fixada em 2,474%.</p>
<p class="text-align-justify">&nbsp;</p>
<p class="text-align-justify"><br>» <a href="/sites/default/files/2026-07/Taxa_Anual_F%2BPP_0.pdf" target="_blank">Informação de taxas de juro dos Certificados de Aforro - Série F</a></p>
<p class="text-align-justify">» <a href="/sites/default/files/2026-07/Taxa_Anual_E%2BPP.pdf" target="_blank">Informação de taxas de juro dos Certificados de Aforro - Série E</a></p>
<p class="text-align-justify">» <a href="/sites/default/files/2026-07/Taxa_Anual_D%2BPP.pdf" target="_blank">Informação de taxas de juro dos Certificados de Aforro - Série D</a></p>
<p class="text-align-justify">» <a href="/sites/default/files/2026-07/Taxa_Anual_B%2BPP.pdf" target="_blank">Informação de taxas de juro dos Certificados de Aforro - Série B</a></p>
</div>`;

/**
 * Verbatim excerpt of the real ...-em-novembro-de-2026 announcement page (fetched live
 * 2026-11-30). Since September 2026 the announcement links no rate tables at all; the body's own
 * sentence even names the wrong year, so only the description field matches.
 */
const NOVEMBER_2026_HTML = `
<h1 class="page-title">
            Taxas de Juro dos Certificados de Aforro das Séries A, B, D, E e F em novembro de 2026
          </h1>
<div class="field field--name-field-news-description field--type-string-long field--label-hidden field__item">A taxa de juro bruta para novas subscrições de Certificados de Aforro, Série F, em novembro  de 2026 foi fixada em 2,500%</div>
<div class="field field--name-body field--type-text-with-summary field--label-hidden field__item"><p>A taxa de juro bruta para novas subscrições de Certificados de Aforro, Série F, em novembro de 2025 foi fixada em 2,500%.</p>
<p>Para mais informações, consultar o <a href="/pt/aforristas/simuladores/simulador-certificados-de-aforro">Simulador de Certificados de Aforro</a>.</p></div>`;

/**
 * Verbatim excerpt of the real Certificados de Aforro page (IGCP_RATES_PAGE_URL, fetched live
 * 2026-11-30): its "Taxas de Juro" section is a form that computes each cohort's rate in the
 * browser, with no table to download.
 */
const RATES_PAGE_HTML_WITHOUT_TABLES = `
<p>A taxa de juro bruta para novas subscrições de Certificados de Aforro, Série F, em novembro de 2026 foi fixada em 2,500%.</p>
<p><a href="/pt/ficha-tecnica-certificados-de-aforro-serie-d">Ficha Técnica</a></p>
<h3>Taxas de Juro</h3>
<form class="webform-submission-form webform-submission-simulador-taxas-form" action="/pt/aforristas/produtos-de-aforro/certificados-de-aforro" method="post" id="webform-submission-simulador-taxas-node-60-add-form" accept-charset="UTF-8">`;

/** The rates page as it would read if IGCP linked the tables from it again. */
const RATES_PAGE_HTML_WITH_TABLES = `
<h3>Taxas de Juro</h3>
<p>» <a href="/sites/default/files/2026-12/Taxa_Anual_E%2BPP_1.pdf">Série E</a></p>
<p>» <a href="/sites/default/files/2026-12/Taxa_Anual_D%2BPP_1.pdf">Série D</a></p>`;

const NOW = () => new Date(Date.UTC(2026, 7, 6));
const AUGUST_2026 = new Date(Date.UTC(2026, 7, 1));

/**
 * The real August-2026 figures from IGCP's Série D / Série E tables. They are premium-inclusive,
 * and they are gaps over the C/D/E base of 3.474% (= F's published 2.474% + the 1.00pp formula
 * offset), NOT over F's raw 2.474%:
 *   D 4,474% - 3,474% = +1.00pp  (2016/2017 cohorts, at/near their 10y maturity)
 *   E 4,474% - 3,474% = +1.00pp  (2017 - Aug 2021 cohorts, E's year 6-10 bracket)
 *   E 3,974% - 3,474% = +0.50pp  (Sep 2021 - 2023 cohorts, E's year 2-5 bracket)
 * Against F's raw figure these would imply +2.00pp / +1.50pp, which do not exist in Série E's
 * schedule at all (it tops out at +1.0pp) — that mismatch is what exposed the missing offset.
 */
const REAL_GROSS_RATES = { D: [4.474], E: [4.474, 3.974] };

/** F's published figure and the C/D/E base derived from it, in whole bps, for August 2026. */
const SERIE_F_BPS = 247;
const SERIE_CDE_BPS = 347;

const ASSET_KEYS: Record<string, number> = { 'CA-SERIE-C': 11, 'CA-SERIE-D': 12, 'CA-SERIE-E': 13, 'CA-SERIE-F': 14 };

interface Harness {
  deps: CertificadoAforroRateSyncDeps;
  fetch: ReturnType<typeof vi.fn>;
  findSyncedMonths: ReturnType<typeof vi.fn>;
  ocr: ReturnType<typeof vi.fn>;
  upsert: ReturnType<typeof vi.fn>;
}

function htmlResponse(body: string) {
  return { arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)), ok: true, status: 200, text: () => Promise.resolve(body) };
}

/** `YYYY-MM-01` months from `fromMonth` on, for a store in which every month already synced. */
function monthsFrom(fromMonth: string, count = 24): string[] {
  const start = new Date(`${fromMonth}T00:00:00Z`);
  return Array.from({ length: count }, (_, index) =>
    new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + index, 1)).toISOString().slice(0, 10));
}

const LISTING_PAGES = [NEWS_LISTING_PAGE_0, NEWS_LISTING_PAGE_1, NEWS_LISTING_PAGE_2];
const OCTOBER_2026_URL = 'https://www.igcp.pt/pt/noticias/taxas-de-juro-dos-certificados-de-aforro-das-series-b-d-e-e-f-em-outubro-2026';
const NOVEMBER_2026_URL = 'https://www.igcp.pt/pt/noticias/taxas-de-juro-dos-certificados-de-aforro-das-series-b-d-e-e-f-em-novembro-de-2026';

function makeHarness(
  options: {
    html?: string;
    /** The news listing's pages, by page number; past the last, an empty results block. */
    listingPages?: string[];
    listingResponse?: () => unknown;
    missingAssets?: string[];
    ocrAnswer?: (series: string) => string;
    /** Announcement pages by address; an address not named here answers `pageResponse` or `html`. */
    pageResponse?: () => unknown;
    pages?: Record<string, string>;
    pdfResponse?: () => unknown;
    ratesPageResponse?: () => unknown;
    /** Months whose Série F row exists; by default every month, so nothing is backfilled. */
    syncedMonths?: string[];
  } = {},
): Harness {
  const upsert = vi.fn().mockResolvedValue(undefined);
  const ocr = vi.fn((input: { images: string[]; prompt: string }) =>
    Promise.resolve({
      answer: (options.ocrAnswer ?? ((series: string) => JSON.stringify({ grossRatesPercent: REAL_GROSS_RATES[series as 'D' | 'E'], uncertain: false })))(
        /SÉRIE (\w)/.exec(input.prompt)?.[1] ?? 'D',
      ),
    }),
  );

  const findSyncedMonths = vi.fn((_financialAssetKey: number, fromMonth: string) =>
    Promise.resolve(options.syncedMonths ?? monthsFrom(fromMonth)));
  const store: RateSyncStore = {
    findFinancialAssetKey: (symbol) =>
      Promise.resolve(options.missingAssets?.includes(symbol) ? undefined : ASSET_KEYS[symbol]),
    findSyncedMonths,
    upsertRatePeriod: upsert,
  };

  const fetchImpl = vi.fn((url: string) => {
    if (url.endsWith('.pdf')) return Promise.resolve(options.pdfResponse?.() ?? pdfResponse());
    if (url === IGCP_RATES_PAGE_URL) {
      return Promise.resolve(options.ratesPageResponse?.() ?? htmlResponse(RATES_PAGE_HTML_WITHOUT_TABLES));
    }
    if (url.startsWith('https://www.igcp.pt/pt/noticias?')) {
      const page = Number(new URL(url).searchParams.get('page'));
      return Promise.resolve(options.listingResponse?.() ?? htmlResponse((options.listingPages ?? LISTING_PAGES)[page] ?? '<div class="view-content row"></div>'));
    }
    const page = options.pages?.[url];
    if (page !== undefined) return Promise.resolve(htmlResponse(page));
    return Promise.resolve(options.pageResponse?.() ?? htmlResponse(options.html ?? AUGUST_2026_HTML));
  });

  return {
    deps: {
      convertPdfToImage: () => Promise.resolve(['base64-png']),
      fetch: fetchImpl as unknown as typeof fetch,
      now: NOW,
      ocr,
      store,
    },
    fetch: fetchImpl,
    findSyncedMonths,
    ocr,
    upsert,
  };
}

function notFoundResponse() {
  return { arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)), ok: false, status: 404, text: () => Promise.resolve('') };
}

function pdfResponse() {
  return { arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)), ok: true, status: 200, text: () => Promise.resolve('') };
}

/**
 * Collapses the dry-run store's calls into `{ symbol: baseRateBps }` via the fake asset keys, for
 * one month when `effectiveMonth` is given.
 */
function writtenRates(upsert: ReturnType<typeof vi.fn>, effectiveMonth?: string): Record<string, number> {
  const bySymbol: Record<string, number> = {};
  for (const [input] of upsert.mock.calls as [{ baseRateBps: number; effectiveMonth: string; financialAssetKey: number }][]) {
    if (effectiveMonth && input.effectiveMonth !== effectiveMonth) continue;
    const symbol = Object.entries(ASSET_KEYS).find(([, key]) => key === input.financialAssetKey)?.[0];
    if (symbol) bySymbol[symbol] = input.baseRateBps;
  }
  return bySymbol;
}

const JOB = pgBossJob<Record<string, never>>({});

beforeEach(() => {
  sentry.captureException.mockReset();
  sentry.captureMessage.mockReset();
  logger.warn.mockReset();
});

/** The series named by the warnings logged this run, in order. */
function warnedSeries(): unknown[] {
  return (logger.warn.mock.calls as [{ symbol?: unknown }, string][]).map(([context]) => context.symbol);
}

describe('certificado-aforro-rate-sync queue', () => {
  it('creates an exclusive, no-retry queue and schedules it daily in UTC', async () => {
    const boss = { createQueue: vi.fn().mockResolvedValue(undefined), schedule: vi.fn().mockResolvedValue(undefined) };

    await ensureCertificadoAforroRateSyncQueue(boss);
    await scheduleCertificadoAforroRateSyncAutoJob(boss);

    // objectContaining: 'exclusive' + no retries is the invariant (one rate sync at a time, never
    // re-run automatically). Orthogonal options such as an expiry or a dead-letter target must not
    // fail this test.
    expect(boss.createQueue).toHaveBeenCalledWith(
      CERTIFICADO_AFORRO_RATE_SYNC_QUEUE,
      expect.objectContaining({ policy: 'exclusive', retryLimit: 0 }),
    );
    expect(boss.schedule).toHaveBeenCalledWith(
      CERTIFICADO_AFORRO_RATE_SYNC_QUEUE,
      CERTIFICADO_AFORRO_RATE_SYNC_CRON,
      {},
      { key: CERTIFICADO_AFORRO_RATE_SYNC_QUEUE, singletonKey: CERTIFICADO_AFORRO_RATE_SYNC_QUEUE, tz: 'UTC' },
    );
  });
});

describe('IGCP page/link addressing', () => {
  it('builds the live announcement URL for the target month', () => {
    expect(buildAnnouncementUrl(AUGUST_2026)).toBe(
      'https://www.igcp.pt/pt/noticias/taxas-de-juro-dos-certificados-de-aforro-das-series-b-d-e-e-f-em-agosto-de-2026',
    );
    expect(buildAnnouncementUrl(new Date(Date.UTC(2026, 2, 1)))).toContain('em-março-de-2026');
  });

  it('scrapes each series PDF link from the page, tolerating the re-upload suffix', () => {
    expect(extractPdfLink(AUGUST_2026_HTML, 'D')).toBe('https://www.igcp.pt/sites/default/files/2026-07/Taxa_Anual_D%2BPP.pdf');
    expect(extractPdfLink(AUGUST_2026_HTML, 'E')).toBe('https://www.igcp.pt/sites/default/files/2026-07/Taxa_Anual_E%2BPP.pdf');
    expect(extractPdfLink('<a href="/f/Taxa_Anual_D+PP_2.pdf">x</a>', 'D')).toBe('https://www.igcp.pt/f/Taxa_Anual_D+PP_2.pdf');
    expect(extractPdfLink('<p>no links here</p>', 'D')).toBeNull();
  });

  it('finds no table link on the real November-2026 announcement or rates page', () => {
    for (const html of [NOVEMBER_2026_HTML, RATES_PAGE_HTML_WITHOUT_TABLES]) {
      expect(extractPdfLink(html, 'D')).toBeNull();
      expect(extractPdfLink(html, 'E')).toBeNull();
    }
  });
});

describe('IGCP announcement lookup on the news listing', () => {
  it('reads every month on the real listing, October 2026 at its address without "de" before the year', () => {
    const listed = parseAnnouncementListing(NEWS_LISTING_PAGE_0);

    expect(listed.map(({ effectiveMonth }) => effectiveMonth)).toEqual(monthsFrom('2026-02-01', 10).reverse());
    expect(listed.find(({ effectiveMonth }) => effectiveMonth === '2026-10-01')?.url).toBe(OCTOBER_2026_URL);
    expect(listed.find(({ effectiveMonth }) => effectiveMonth === '2026-03-01')?.url).toMatch(/-em-marco-de-2026$/u);
  });

  it('reads titles cut short with "..." or with the month capitalised', () => {
    const listed = new Map(parseAnnouncementListing(NEWS_LISTING_PAGE_1).map(({ effectiveMonth, url }) => [effectiveMonth, url]));

    expect(listed.get('2025-06-01')).toMatch(/-em-junho-de-2025$/u);
    expect(listed.get('2025-05-01')).toMatch(/-em-maio-de-2025$/u);
    expect(listed.get('2025-01-01')).toMatch(/-series-b-c-d-e-e-f-em-janeiro-de-2025$/u);
  });

  it('falls back to the address when the title is cut before the month, and skips other news', () => {
    const html = [
      '<a href="/pt/noticias/taxas-de-juro-dos-certificados-de-aforro-das-series-b-d-e-e-f-em-julho-2027" rel="bookmark"><span>Taxas de Juro dos Certificados de Aforro das Séries A, B...</span></a>',
      '<a href="/pt/noticias/alteracao-dos-limites-maximos-dos-valores-de-subscricao-certificados-de-aforro-da-serie-f" rel="bookmark"><span>Alteração dos limites máximos dos valores de subscrição - Certificados de Aforro da Série F</span></a>',
      '<a href="/pt/noticias/premio-de-remuneracao-dos-certificados-do-tesouro-poupanca-valor-20" rel="bookmark"><span>Prémio de remuneração dos Certificados do Tesouro Poupança Valor</span></a>',
    ].join('\n');

    expect(parseAnnouncementListing(html)).toEqual([
      { effectiveMonth: '2027-07-01', url: 'https://www.igcp.pt/pt/noticias/taxas-de-juro-dos-certificados-de-aforro-das-series-b-d-e-e-f-em-julho-2027' },
    ]);
  });

  it('reads absolute links as well as relative ones', () => {
    const html = '<a href="https://www.igcp.pt/pt/noticias/taxas-de-juro-dos-certificados-de-aforro-das-series-b-d-e-e-f-em-outubro-2026"><span>Taxas de Juro dos Certificados de Aforro das Séries A, B, D, E e F em outubro 2026</span></a>';

    expect(parseAnnouncementListing(html)).toEqual([{ effectiveMonth: '2026-10-01', url: OCTOBER_2026_URL }]);
  });

  it('skips an item whose title and address name different months', () => {
    const html = '<a href="/pt/noticias/taxas-de-juro-dos-certificados-de-aforro-das-series-b-d-e-e-f-em-novembro-de-2026"><span>Taxas de Juro dos Certificados de Aforro das Séries A, B, D, E e F em novembro de 2025</span></a>';

    expect(parseAnnouncementListing(html)).toEqual([]);
  });

  it('warns when the first listing page names no announcement at all', async () => {
    const { fetch } = makeHarness({ listingPages: ['<div class="view-content row"><p>Sem resultados</p></div>'] });

    const lookup = await findAnnouncementUrls(['2026-11-01'], fetch as unknown as typeof globalThis.fetch);

    expect(lookup).toEqual({ found: new Map(), listingRead: true });
    expect((logger.warn.mock.calls as [unknown, string][]).some(([, message]) => message.includes('names no rate announcement'))).toBe(true);
  });

  it('reads only as many listing pages as the wanted months need', async () => {
    const { fetch } = makeHarness();

    const current = await findAnnouncementUrls(['2026-11-01'], fetch as unknown as typeof globalThis.fetch);
    expect(current.found.get('2026-11-01')).toBe(NOVEMBER_2026_URL);
    expect(fetch).toHaveBeenCalledTimes(1);

    fetch.mockClear();
    const backfill = await findAnnouncementUrls(['2025-12-01', '2026-10-01', '2026-11-01'], fetch as unknown as typeof globalThis.fetch);
    expect(backfill.found.get('2025-12-01')).toMatch(/-em-dezembro-de-2025$/u);
    expect(backfill.found.get('2026-10-01')).toBe(OCTOBER_2026_URL);
    expect((fetch.mock.calls as [string][]).map(([url]) => url)).toEqual([buildAnnouncementListingUrl(0), buildAnnouncementListingUrl(1)]);
  });

  it('never throws when the listing cannot be read, and says so', async () => {
    const { fetch } = makeHarness({ listingResponse: notFoundResponse });

    const lookup = await findAnnouncementUrls(['2026-11-01'], fetch as unknown as typeof globalThis.fetch);

    expect(lookup).toEqual({ found: new Map(), listingRead: false });
  });
});

describe('Série F HTML extraction', () => {
  it('extracts the published rate at full published precision', () => {
    expect(extractSerieFRateTenthBps(AUGUST_2026_HTML, AUGUST_2026)).toBe(2474);
  });

  it('tolerates HTML entities and non-breaking spaces in the sentence', () => {
    const html = 'S&eacute;rie F,&nbsp;em mar&ccedil;o de 2026 foi fixada em 2,195 %';
    expect(extractSerieFRateTenthBps(html, new Date(Date.UTC(2026, 2, 1)))).toBe(2195);
  });

  it('reads the November-2026 page, whose only correctly dated sentence has a double space', () => {
    expect(extractSerieFRateTenthBps(NOVEMBER_2026_HTML, new Date(Date.UTC(2026, 10, 1)))).toBe(2500);
  });

  it('returns null (no throw) when the sentence is absent or names another month', () => {
    expect(extractSerieFRateTenthBps('<p>nothing to see</p>', AUGUST_2026)).toBeNull();
    expect(extractSerieFRateTenthBps(AUGUST_2026_HTML, new Date(Date.UTC(2026, 8, 1)))).toBeNull();
  });

  it('rounds tenths of a basis point half-up rather than truncating', () => {
    // 2,474% -> 247.4bp -> 247; 2,356% -> 235.6bp -> 236 (truncation would bias every month down).
    expect(tenthBpsToBps(2474)).toBe(247);
    expect(tenthBpsToBps(2356)).toBe(236);
  });
});

describe('Séries C/D/E base-rate derivation', () => {
  it("holds C/D/E's caps exactly 1.00pp above Série F's, which is what makes the offset exact when capped", () => {
    // min(x, 250) + 100 === min(x + 100, 350) only because the cap gap equals the formula gap.
    expect(assertCapOffsetIdentity()).toEqual({ ok: true });
    expect(CERTIFICADO_AFORRO_SERIES_CONSTANTS['CA-SERIE-F']?.capBps).toBe(250);
    for (const symbol of ['CA-SERIE-C', 'CA-SERIE-D', 'CA-SERIE-E']) {
      expect(CERTIFICADO_AFORRO_SERIES_CONSTANTS[symbol]?.capBps).toBe(350);
    }
  });
});

describe('D/E cross-check', () => {
  it("accepts the real Série E table against the derived C/D/E base, landing on E's documented brackets", () => {
    // E's schedule is +0.5pp (yr 2-5) and +1.0pp (yr 6-10). Against the 3.474% derived base the
    // two published rates resolve to exactly those two brackets.
    expect(4474 - 3474).toBe(1000); // +1.00pp -> year 6-10
    expect(3974 - 3474).toBe(500); //  +0.50pp -> year 2-5
    expect(crossCheckGrossRates([4474, 3974], 3474).ok).toBe(true);
  });

  it('accepts a zero premium (a first-year cohort)', () => {
    expect(crossCheckGrossRates([3474], 3474).ok).toBe(true);
  });

  it('rejects a rate below the base rate, an implausible premium, or a non-0.25pp step', () => {
    expect(crossCheckGrossRates([3000], 3474).ok).toBe(false);
    expect(crossCheckGrossRates([9474], 3474).ok).toBe(false);
    expect(crossCheckGrossRates([4574], 3474).ok).toBe(false);
  });

  it('cannot by itself catch a whole-percentage-point offset error — hence the explicit derivation', () => {
    // Documented limitation: 100bps is 4 x 0.25pp, so omitting the formula offset still "passes".
    // This test pins that blind spot so nobody mistakes the cross-check for a formula guard.
    expect(crossCheckGrossRates([4474, 3974], 2474).ok).toBe(true);
  });
});

describe('rate upsert SQL', () => {
  const { db } = kyselyDouble();

  it('never overwrites a MANUAL_OVERRIDE row', () => {
    const query = buildRateUpsertQuery(
      db,
      { baseRateBps: 247, effectiveMonth: '2026-08-01', financialAssetKey: 42 },
      new Date(Date.UTC(2026, 7, 6)),
    ).compile();

    expect(query.sql).toContain('on conflict ("financial_asset_key", "effective_month") do update');
    expect(query.sql).toMatch(/where "certificado_aforro_rate_period"\."source" != \$(\d+)$/);
    const [, overrideParameter] = /!= \$(\d+)$/.exec(query.sql) ?? [];
    expect(query.parameters[Number(overrideParameter) - 1]).toBe('MANUAL_OVERRIDE');
    expect(query.sql).toMatch(/"base_rate_bps" = \$(\d+)/);
    const [, rateParameter] = /"base_rate_bps" = \$(\d+)/.exec(query.sql) ?? [];
    expect(query.parameters[Number(rateParameter) - 1]).toBe(247);
  });

  it('defaults the provenance to a real scrape', () => {
    const query = buildRateUpsertQuery(
      db,
      { baseRateBps: 247, effectiveMonth: '2026-08-01', financialAssetKey: 42 },
      new Date(Date.UTC(2026, 7, 6)),
    ).compile();

    expect(query.parameters).toContain('IGCP_PDF_SCRAPE');
  });

  it('carries a caller-supplied provenance onto both insert and update', () => {
    // The merge matters as much as the insert: a Série C row written before the
    // label existed keeps its old, false `IGCP_PDF_SCRAPE` for as long as the
    // update does not touch the column.
    const query = buildRateUpsertQuery(
      db,
      { baseRateBps: 347, effectiveMonth: '2026-08-01', financialAssetKey: 43, source: 'IGCP_DERIVED_NO_SERIES_CROSSCHECK' },
      new Date(Date.UTC(2026, 7, 6)),
    ).compile();

    expect(query.parameters).not.toContain('IGCP_PDF_SCRAPE');
    expect(query.parameters.filter((parameter) => parameter === 'IGCP_DERIVED_NO_SERIES_CROSSCHECK')).toHaveLength(2);
  });
});

describe('handleCertificadoAforroRateSyncAutoJob', () => {
  it('writes F, D, E and C when the page and both PDF cross-checks agree', async () => {
    const { deps, upsert } = makeHarness();

    const result = await handleCertificadoAforroRateSyncAutoJob(JOB, deps);

    expect(result.outcome).toBe('completed');
    expect(result.written).toEqual(['CA-SERIE-F', 'CA-SERIE-D', 'CA-SERIE-E', 'CA-SERIE-C']);

    // Série C is the only series with no published table to check
    // against, so its rows say so. F/D/E are cross-checked and stay unlabelled.
    const calls = upsert.mock.calls.map((c) => c[0] as { financialAssetKey: number; source?: string });
    const sourced = calls.filter((c) => c.source !== undefined);
    expect(sourced).toHaveLength(1);
    expect(sourced[0]?.source).toBe('IGCP_DERIVED_NO_SERIES_CROSSCHECK');
    // F stores the published Euribor-3M figure; C/D/E store it + the 1.00pp formula offset.
    expect(writtenRates(upsert)).toEqual({
      'CA-SERIE-C': SERIE_CDE_BPS,
      'CA-SERIE-D': SERIE_CDE_BPS,
      'CA-SERIE-E': SERIE_CDE_BPS,
      'CA-SERIE-F': SERIE_F_BPS,
    });
    for (const call of upsert.mock.calls) {
      expect(call[0]).toMatchObject({ effectiveMonth: '2026-08-01' });
    }
    expect(sentry.captureException).not.toHaveBeenCalled();
    expect(sentry.captureMessage).not.toHaveBeenCalled();
  });

  it('never writes Séries C/D/E at Série F\'s raw published figure (the +1.00pp offset bug)', async () => {
    const { deps, upsert } = makeHarness();

    await handleCertificadoAforroRateSyncAutoJob(JOB, deps);

    for (const [symbol, rate] of Object.entries(writtenRates(upsert))) {
      if (symbol === 'CA-SERIE-F') continue;
      expect(rate).not.toBe(SERIE_F_BPS);
      expect(rate - SERIE_F_BPS).toBe(100);
    }
  });

  it('treats a 404 before the overdue day as not-yet-published: no writes, no Sentry noise', async () => {
    const { deps, upsert } = makeHarness({ pageResponse: notFoundResponse });

    const result = await handleCertificadoAforroRateSyncAutoJob(JOB, deps);

    expect(result).toEqual({ backfill: [], crossChecks: {}, outcome: 'not-published', written: [] });
    expect(upsert).not.toHaveBeenCalled();
    expect(sentry.captureException).not.toHaveBeenCalled();
    expect(sentry.captureMessage).not.toHaveBeenCalled();
  });

  it('alerts and writes nothing when the page fetch fails for any other reason', async () => {
    const { deps, upsert } = makeHarness({
      pageResponse: () => ({ arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)), ok: false, status: 503, text: () => Promise.resolve('') }),
    });

    const result = await handleCertificadoAforroRateSyncAutoJob(JOB, deps);

    expect(result).toEqual({ backfill: [], crossChecks: {}, outcome: 'fetch-failed', written: [] });
    expect(upsert).not.toHaveBeenCalled();
    expect(sentry.captureException).toHaveBeenCalledWith(
      expect.anything(),
      { tags: { job: 'certificado-aforro-rate-sync', stage: 'fetch-page' } },
    );
  });

  it('alerts and writes nothing when a published page has no Série F sentence', async () => {
    const { deps, upsert } = makeHarness({ html: '<h1>Taxas de Juro dos Certificados de Aforro</h1>' });

    const result = await handleCertificadoAforroRateSyncAutoJob(JOB, deps);

    expect(result.outcome).toBe('parse-failed');
    expect(upsert).not.toHaveBeenCalled();
    expect(sentry.captureMessage).toHaveBeenCalledWith(
      expect.stringContaining('Série F rate sentence not found'),
      expect.objectContaining({
        tags: { job: 'certificado-aforro-rate-sync', series: 'CA-SERIE-F', stage: 'parse-serie-f' },
      }),
    );
  });

  // Série F's sanity ceiling is its own 2.50% legal cap, not a generic band — IGCP's published
  // figure is already clamped to it, so anything above means we parsed the wrong number. This
  // matters because F is the only series with no independent cross-check of its own.
  it.each([
    ['a wildly misplaced decimal', '24,740%'],
    ['a figure just above Série F\'s 2.50% cap', '2,600%'],
  ])('alerts and writes nothing for %s', async (_label, published) => {
    const { deps, upsert } = makeHarness({ html: `Série F, em agosto de 2026 foi fixada em ${published}` });

    const result = await handleCertificadoAforroRateSyncAutoJob(JOB, deps);

    expect(result.outcome).toBe('sanity-failed');
    expect(upsert).not.toHaveBeenCalled();
    expect(sentry.captureMessage).toHaveBeenCalledWith(
      expect.stringContaining('sanity check failed'),
      expect.objectContaining({
        tags: { job: 'certificado-aforro-rate-sync', series: 'CA-SERIE-F', stage: 'sanity-check' },
      }),
    );
  });

  it("still derives C/D/E correctly when Série F's figure is pinned at F's 2.50% cap", async () => {
    // Euribor 3M >= 2.50% => F publishes its capped 2,500%. C/D/E's true capped base is
    // min(Euribor + 100bps, 350bps) = 350bps, which is exactly 250 + 100 — the caps differ by the
    // same 100bps as the formulas, so no special-casing is needed.
    const { deps, upsert } = makeHarness({
      html: 'Série F, em agosto de 2026 foi fixada em 2,500%',
      ocrAnswer: (series) => JSON.stringify({ grossRatesPercent: series === 'D' ? [4.5] : [4.5, 4], uncertain: false }),
    });

    const result = await handleCertificadoAforroRateSyncAutoJob(JOB, deps);

    expect(result.outcome).toBe('completed');
    expect(writtenRates(upsert)).toEqual({
      'CA-SERIE-C': 350,
      'CA-SERIE-D': 350,
      'CA-SERIE-E': 350,
      'CA-SERIE-F': 250,
    });
    expect(sentry.captureMessage).not.toHaveBeenCalled();
  });

  // --- cross-check UNAVAILABLE: the safety net didn't run, which is not evidence against the
  // arithmetically-derived rate. C/D/E are still written, with a distinct Sentry stage. ---
  describe.each([
    ['an UNCERTAIN OCR response', () => JSON.stringify({ grossRatesPercent: [], uncertain: true })],
    ['a bare UNCERTAIN string (schema-less refusal)', () => 'UNCERTAIN'],
    ['a non-numeric OCR answer', () => JSON.stringify({ grossRatesPercent: ['4,474%'], uncertain: false })],
    ['no answer at all', () => ''],
  ])('when the cross-check cannot run because of %s', (_label, ocrAnswer) => {
    it('still writes the derived C/D/E rate, but alerts that it went unverified', async () => {
      const { deps, upsert } = makeHarness({ ocrAnswer });

      const result = await handleCertificadoAforroRateSyncAutoJob(JOB, deps);

      expect(result.crossChecks).toEqual({ D: 'unavailable', E: 'unavailable' });
      expect(result.written).toEqual(['CA-SERIE-F', 'CA-SERIE-D', 'CA-SERIE-E', 'CA-SERIE-C']);
      expect(writtenRates(upsert)).toEqual({
        'CA-SERIE-C': SERIE_CDE_BPS,
        'CA-SERIE-D': SERIE_CDE_BPS,
        'CA-SERIE-E': SERIE_CDE_BPS,
        'CA-SERIE-F': SERIE_F_BPS,
      });
      // One alert per series whose safety net didn't run, tagged so alert routing can tell this
      // apart from a genuine disagreement.
      expect(sentry.captureException).toHaveBeenCalledTimes(2);
      expect(sentry.captureException).toHaveBeenCalledWith(
        expect.anything(),
        { tags: { job: 'certificado-aforro-rate-sync', series: 'CA-SERIE-D', stage: 'cross-check-unavailable' } },
      );
      expect(sentry.captureMessage).not.toHaveBeenCalled();
    });
  });

  it('still writes C/D/E, and alerts, when a linked PDF fails for a reason other than being gone', async () => {
    const { deps } = makeHarness({
      pdfResponse: () => ({ arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)), ok: false, status: 503, text: () => Promise.resolve('') }),
    });

    const result = await handleCertificadoAforroRateSyncAutoJob(JOB, deps);

    expect(result.crossChecks).toEqual({ D: 'unavailable', E: 'unavailable' });
    expect(result.written).toEqual(['CA-SERIE-F', 'CA-SERIE-D', 'CA-SERIE-E', 'CA-SERIE-C']);
    expect(sentry.captureException).toHaveBeenCalledTimes(2);
  });

  // --- cross-check SOURCE MISSING: IGCP no longer publishes the table (true since September 2026).
  // That is the publisher's choice, not a fault of ours, so it is a warning in the log and never a
  // daily Sentry error; the rates themselves still come from the official page. ---
  describe('when IGCP publishes no table to cross-check against', () => {
    const NOVEMBER_NOW = () => new Date(Date.UTC(2026, 10, 17));

    it('writes every series from the official page and only warns, once per series', async () => {
      const { deps, upsert } = makeHarness({ html: NOVEMBER_2026_HTML });

      const result = await handleCertificadoAforroRateSyncAutoJob(JOB, { ...deps, now: NOVEMBER_NOW });

      expect(result.outcome).toBe('completed');
      expect(result.crossChecks).toEqual({ D: 'source-missing', E: 'source-missing' });
      expect(result.written).toEqual(['CA-SERIE-F', 'CA-SERIE-D', 'CA-SERIE-E', 'CA-SERIE-C']);
      expect(writtenRates(upsert)).toEqual({ 'CA-SERIE-C': 350, 'CA-SERIE-D': 350, 'CA-SERIE-E': 350, 'CA-SERIE-F': 250 });
      expect(warnedSeries()).toEqual(['CA-SERIE-D', 'CA-SERIE-E']);
      expect(sentry.captureException).not.toHaveBeenCalled();
      expect(sentry.captureMessage).not.toHaveBeenCalled();
    });

    it('treats a linked PDF that answers 404 as missing, not as an error', async () => {
      const { deps, upsert } = makeHarness({ pdfResponse: notFoundResponse });

      const result = await handleCertificadoAforroRateSyncAutoJob(JOB, deps);

      expect(result.crossChecks).toEqual({ D: 'source-missing', E: 'source-missing' });
      expect(result.written).toEqual(['CA-SERIE-F', 'CA-SERIE-D', 'CA-SERIE-E', 'CA-SERIE-C']);
      expect(writtenRates(upsert)['CA-SERIE-D']).toBe(SERIE_CDE_BPS);
      expect(warnedSeries()).toEqual(['CA-SERIE-D', 'CA-SERIE-E']);
      expect(sentry.captureException).not.toHaveBeenCalled();
      expect(sentry.captureMessage).not.toHaveBeenCalled();
    });

    it('still writes every series when the rates page itself cannot be read', async () => {
      const { deps } = makeHarness({
        html: NOVEMBER_2026_HTML,
        ratesPageResponse: () => ({ arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)), ok: false, status: 503, text: () => Promise.resolve('') }),
      });

      const result = await handleCertificadoAforroRateSyncAutoJob(JOB, { ...deps, now: NOVEMBER_NOW });

      expect(result.crossChecks).toEqual({ D: 'source-missing', E: 'source-missing' });
      expect(result.written).toEqual(['CA-SERIE-F', 'CA-SERIE-D', 'CA-SERIE-E', 'CA-SERIE-C']);
      expect(sentry.captureException).not.toHaveBeenCalled();
      expect(sentry.captureMessage).not.toHaveBeenCalled();
    });
  });

  it('cross-checks against the tables the official rates page links when the announcement links none', async () => {
    const { deps, fetch } = makeHarness({
      html: '<p>A taxa de juro bruta para novas subscrições de Certificados de Aforro, Série F, em agosto de 2026 foi fixada em 2,474%.</p>',
      ratesPageResponse: () => htmlResponse(RATES_PAGE_HTML_WITH_TABLES),
    });

    const result = await handleCertificadoAforroRateSyncAutoJob(JOB, deps);

    expect(result.crossChecks).toEqual({ D: 'passed', E: 'passed' });
    const fetched = (fetch.mock.calls as [string][]).map(([url]) => url);
    expect(fetched).toContain('https://www.igcp.pt/sites/default/files/2026-12/Taxa_Anual_D%2BPP_1.pdf');
    expect(fetched).toContain('https://www.igcp.pt/sites/default/files/2026-12/Taxa_Anual_E%2BPP_1.pdf');
    // One read of the rates page serves both series.
    expect(fetched.filter((url) => url === IGCP_RATES_PAGE_URL)).toHaveLength(1);
    expect(sentry.captureException).not.toHaveBeenCalled();
  });

  it('does not read the rates page when the announcement links both tables', async () => {
    const { deps, fetch } = makeHarness();

    await handleCertificadoAforroRateSyncAutoJob(JOB, deps);

    expect((fetch.mock.calls as [string][]).map(([url]) => url)).not.toContain(IGCP_RATES_PAGE_URL);
  });

  // --- cross-check DISAGREED: real evidence the derivation may be wrong, so withhold. ---
  it('does not write D or C when D\'s table genuinely disagrees with the derived base rate', async () => {
    const { deps, upsert } = makeHarness({
      ocrAnswer: (series) =>
        JSON.stringify({ grossRatesPercent: series === 'D' ? [4.512] : REAL_GROSS_RATES.E, uncertain: false }),
    });

    const result = await handleCertificadoAforroRateSyncAutoJob(JOB, deps);

    expect(result.crossChecks).toEqual({ D: 'disagreed', E: 'passed' });
    expect(result.written).toEqual(['CA-SERIE-F', 'CA-SERIE-E']);
    expect(upsert).toHaveBeenCalledTimes(2);
    expect(sentry.captureMessage).toHaveBeenCalledWith(
      expect.stringContaining('cross-check disagreed for CA-SERIE-D'),
      expect.objectContaining({
        tags: { job: 'certificado-aforro-rate-sync', series: 'CA-SERIE-D', stage: 'cross-check-mismatch' },
      }),
    );
  });

  it('withholds Série C only when Série D disagreed, never merely because D was unavailable', async () => {
    const disagreed = makeHarness({
      ocrAnswer: (series) =>
        JSON.stringify({ grossRatesPercent: series === 'D' ? [4.512] : REAL_GROSS_RATES.E, uncertain: false }),
    });
    const unavailable = makeHarness({
      ocrAnswer: (series) =>
        series === 'D' ? 'UNCERTAIN' : JSON.stringify({ grossRatesPercent: REAL_GROSS_RATES.E, uncertain: false }),
    });

    const whenDisagreed = await handleCertificadoAforroRateSyncAutoJob(JOB, disagreed.deps);
    const whenUnavailable = await handleCertificadoAforroRateSyncAutoJob(JOB, unavailable.deps);

    expect(whenDisagreed.written).not.toContain('CA-SERIE-C');
    expect(whenUnavailable.written).toContain('CA-SERIE-C');
    expect(whenUnavailable.written).toContain('CA-SERIE-D');
  });

  it('alerts instead of writing when a series has no FinancialAsset row', async () => {
    const { deps, upsert } = makeHarness({ missingAssets: ['CA-SERIE-E'] });

    const result = await handleCertificadoAforroRateSyncAutoJob(JOB, deps);

    expect(result.written).toEqual(['CA-SERIE-F', 'CA-SERIE-D', 'CA-SERIE-C']);
    expect(upsert).toHaveBeenCalledTimes(3);
    expect(sentry.captureMessage).toHaveBeenCalledWith(
      expect.stringContaining('FinancialAsset row missing for CA-SERIE-E'),
      expect.objectContaining({
        tags: { job: 'certificado-aforro-rate-sync', series: 'CA-SERIE-E', stage: 'lookup' },
      }),
    );
  });

  it('alerts and keeps going when an upsert throws', async () => {
    const { deps, upsert } = makeHarness();
    upsert.mockRejectedValueOnce(new Error('db down'));

    const result = await handleCertificadoAforroRateSyncAutoJob(JOB, deps);

    expect(result.written).toEqual(['CA-SERIE-D', 'CA-SERIE-E', 'CA-SERIE-C']);
    expect(sentry.captureException).toHaveBeenCalledTimes(1);
  });
});

describe('months that never synced, and announcements that cannot be found', () => {
  const NOVEMBER_30 = () => new Date(Date.UTC(2026, 10, 30));
  const EVERY_EARLIER_MONTH = monthsFrom('2025-11-01', BACKFILL_MONTHS);

  it('fills a month that never synced from its own announcement, found on the listing without "de"', async () => {
    const { deps, fetch, upsert } = makeHarness({
      pages: { [NOVEMBER_2026_URL]: NOVEMBER_2026_HTML, [OCTOBER_2026_URL]: OCTOBER_2026_ANNOUNCEMENT_HTML },
      syncedMonths: EVERY_EARLIER_MONTH.filter((month) => month !== '2026-10-01'),
    });

    const result = await handleCertificadoAforroRateSyncAutoJob(JOB, { ...deps, now: NOVEMBER_30 });

    expect(result.outcome).toBe('completed');
    expect(result.backfill).toEqual([
      {
        crossChecks: { D: 'source-missing', E: 'source-missing' },
        effectiveMonth: '2026-10-01',
        outcome: 'completed',
        written: ['CA-SERIE-F', 'CA-SERIE-D', 'CA-SERIE-E', 'CA-SERIE-C'],
      },
    ]);
    expect(writtenRates(upsert, '2026-10-01')).toEqual({
      'CA-SERIE-C': 350,
      'CA-SERIE-D': 350,
      'CA-SERIE-E': 350,
      'CA-SERIE-F': 250,
    });
    const fetched = (fetch.mock.calls as [string][]).map(([url]) => url);
    expect(fetched).toContain(OCTOBER_2026_URL);
    expect(fetched).not.toContain(buildAnnouncementUrl(new Date(Date.UTC(2026, 9, 1))));
    // The current month goes first, so a long backfill can never cost it.
    expect(fetched.indexOf(NOVEMBER_2026_URL)).toBeLessThan(fetched.indexOf(OCTOBER_2026_URL));
    expect((upsert.mock.calls[0]?.[0] as { effectiveMonth: string }).effectiveMonth).toBe('2026-11-01');
    // One read of the rates page serves every month of the run.
    expect(fetched.filter((url) => url === IGCP_RATES_PAGE_URL)).toHaveLength(1);
    expect(sentry.captureException).not.toHaveBeenCalled();
    expect(sentry.captureMessage).not.toHaveBeenCalled();
  });

  it(`looks back no further than ${BACKFILL_MONTHS} months, and leaves synced months alone`, async () => {
    const empty = makeHarness({ pageResponse: notFoundResponse, syncedMonths: [] });

    const result = await handleCertificadoAforroRateSyncAutoJob(JOB, { ...empty.deps, now: NOVEMBER_30 });

    expect(empty.findSyncedMonths).toHaveBeenCalledWith(ASSET_KEYS['CA-SERIE-F'], '2025-11-01');
    expect(result.backfill.map(({ effectiveMonth }) => effectiveMonth)).toEqual(EVERY_EARLIER_MONTH);

    const synced = makeHarness({ pages: { [NOVEMBER_2026_URL]: NOVEMBER_2026_HTML } });
    const steady = await handleCertificadoAforroRateSyncAutoJob(JOB, { ...synced.deps, now: NOVEMBER_30 });
    expect(steady.backfill).toEqual([]);
    expect(writtenRates(synced.upsert)).toEqual({ 'CA-SERIE-C': 350, 'CA-SERIE-D': 350, 'CA-SERIE-E': 350, 'CA-SERIE-F': 250 });
  });

  it("never reads a page for another month as this month's, though its body names this month", async () => {
    // The real November 2026 page's body says "em novembro de 2025 foi fixada em 2,500%".
    const NOVEMBER_2025_URL = 'https://www.igcp.pt/pt/noticias/taxas-de-juro-dos-certificados-de-aforro-das-series-b-d-e-e-f-em-novembro-de-2025';
    const { deps, upsert } = makeHarness({
      pages: { [NOVEMBER_2025_URL]: NOVEMBER_2026_HTML, [NOVEMBER_2026_URL]: NOVEMBER_2026_HTML },
      syncedMonths: EVERY_EARLIER_MONTH.filter((month) => month !== '2025-11-01'),
    });

    const result = await handleCertificadoAforroRateSyncAutoJob(JOB, { ...deps, now: NOVEMBER_30 });

    expect(result.backfill).toEqual([{ crossChecks: {}, effectiveMonth: '2025-11-01', outcome: 'parse-failed', written: [] }]);
    expect(writtenRates(upsert, '2025-11-01')).toEqual({});
    expect(sentry.captureMessage).toHaveBeenCalledWith(
      expect.stringContaining('names another month'),
      expect.objectContaining({ tags: expect.objectContaining({ stage: 'wrong-announcement' }) }),
    );
  });

  it("tries the built address once when the listing's address is gone", async () => {
    const { deps, upsert } = makeHarness({
      pageResponse: notFoundResponse,
      pages: {
        [buildAnnouncementUrl(new Date(Date.UTC(2026, 9, 1)))]: OCTOBER_2026_ANNOUNCEMENT_HTML,
        [NOVEMBER_2026_URL]: NOVEMBER_2026_HTML,
      },
      syncedMonths: EVERY_EARLIER_MONTH.filter((month) => month !== '2026-10-01'),
    });

    const result = await handleCertificadoAforroRateSyncAutoJob(JOB, { ...deps, now: NOVEMBER_30 });

    expect(result.backfill.map(({ outcome }) => outcome)).toEqual(['completed']);
    expect(writtenRates(upsert, '2026-10-01')['CA-SERIE-F']).toBe(250);
    expect(sentry.captureMessage).not.toHaveBeenCalled();
  });

  it('syncs the current month alone when the synced months cannot be read', async () => {
    const { deps, findSyncedMonths } = makeHarness();
    findSyncedMonths.mockRejectedValueOnce(new Error('db down'));

    const result = await handleCertificadoAforroRateSyncAutoJob(JOB, deps);

    expect(result.outcome).toBe('completed');
    expect(result.backfill).toEqual([]);
  });

  it('falls back to the built address when the listing cannot be read', async () => {
    const { deps, upsert } = makeHarness({ listingResponse: () => ({ ok: false, status: 503, text: () => Promise.resolve('') }) });

    const result = await handleCertificadoAforroRateSyncAutoJob(JOB, deps);

    expect(result.outcome).toBe('completed');
    expect(writtenRates(upsert)['CA-SERIE-F']).toBe(SERIE_F_BPS);
  });

  describe(`when the month's announcement is still missing on day ${ANNOUNCEMENT_OVERDUE_DAY}`, () => {
    const december = (day: number) => () => new Date(Date.UTC(2026, 11, day, 5));
    const missingDecember = () => makeHarness({ pageResponse: notFoundResponse });
    const reports = () => (sentry.captureMessage.mock.calls as [string, { fingerprint?: string[]; level?: string }][]).map(([, context]) => context);

    it('stays quiet before that day', async () => {
      const { deps } = missingDecember();

      const result = await handleCertificadoAforroRateSyncAutoJob(JOB, { ...deps, now: december(ANNOUNCEMENT_OVERDUE_DAY - 1) });

      expect(result.outcome).toBe('not-published');
      expect(sentry.captureMessage).not.toHaveBeenCalled();
    });

    it('reports it as one warning per month, however many daily runs miss it', async () => {
      const { deps, upsert } = missingDecember();

      const first = await handleCertificadoAforroRateSyncAutoJob(JOB, { ...deps, now: december(ANNOUNCEMENT_OVERDUE_DAY) });
      await handleCertificadoAforroRateSyncAutoJob(JOB, { ...deps, now: december(ANNOUNCEMENT_OVERDUE_DAY + 5) });

      expect(first.outcome).toBe('announcement-missing');
      expect(upsert).not.toHaveBeenCalled();
      expect(reports()).toHaveLength(2);
      // Same fingerprint every day: Sentry folds the runs into one issue for the month.
      expect(new Set(reports().map(({ fingerprint }) => JSON.stringify(fingerprint)))).toEqual(
        new Set([JSON.stringify(['certificado-aforro-rate-sync', 'announcement-missing', '2026-12-01'])]),
      );
      expect(reports().every(({ level }) => level === 'warning')).toBe(true);
    });

    it('reports an earlier month that never synced and cannot be found, under its own month', async () => {
      const { deps } = makeHarness({
        pageResponse: notFoundResponse,
        pages: { [NOVEMBER_2026_URL]: NOVEMBER_2026_HTML },
        syncedMonths: EVERY_EARLIER_MONTH.filter((month) => month !== '2026-09-01'),
      });

      const result = await handleCertificadoAforroRateSyncAutoJob(JOB, { ...deps, now: NOVEMBER_30 });

      expect(result.outcome).toBe('completed');
      expect(result.backfill).toEqual([{ crossChecks: {}, effectiveMonth: '2026-09-01', outcome: 'announcement-missing', written: [] }]);
      expect(reports().map(({ fingerprint }) => fingerprint?.at(-1))).toEqual(['2026-09-01']);
    });
  });
});
