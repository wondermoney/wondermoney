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
  euriborFractionToTenthBps,
  expectedBaseRateTenthBps,
  extractSerieFRateTenthBps,
  handleCertificadoAforroRateSyncAutoJob,
  IGCP_EURIBOR_URL,
  parseEuriborPage,
  type RateSyncStore,
  tenthBpsToBps,
} from '@app/jobs/certificado-aforro-rate-sync.worker';
import { CERTIFICADO_AFORRO_SERIES_CONSTANTS } from '@service/portfolio/certificado-aforro-calculation.service';

import { pgBossJob } from '../../__tests__/__helpers__/pgboss-job';

import { EURIBOR_JSON_2026_11_30 } from './fixtures/igcp-euribor';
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
</div>`;

/**
 * Verbatim excerpt of the real ...-em-novembro-de-2026 announcement page (fetched live
 * 2026-11-30). The body's own sentence names the wrong year, so only the description field matches.
 */
const NOVEMBER_2026_HTML = `
<h1 class="page-title">
            Taxas de Juro dos Certificados de Aforro das Séries A, B, D, E e F em novembro de 2026
          </h1>
<div class="field field--name-field-news-description field--type-string-long field--label-hidden field__item">A taxa de juro bruta para novas subscrições de Certificados de Aforro, Série F, em novembro  de 2026 foi fixada em 2,500%</div>
<div class="field field--name-body field--type-text-with-summary field--label-hidden field__item"><p>A taxa de juro bruta para novas subscrições de Certificados de Aforro, Série F, em novembro de 2025 foi fixada em 2,500%.</p>
<p>Para mais informações, consultar o <a href="/pt/aforristas/simuladores/simulador-certificados-de-aforro">Simulador de Certificados de Aforro</a>.</p></div>`;

/** An announcement in the live pages' shape, for a month and a published Série F rate. */
function announcementHtml(monthName: string, year: number, published: string): string {
  return `<h1 class="page-title">Taxas de Juro dos Certificados de Aforro das Séries A, B, D, E e F em ${monthName} de ${year}</h1>
<p>A taxa de juro bruta para novas subscrições de Certificados de Aforro, Série F, em ${monthName} de ${year} foi fixada em ${published}.</p>`;
}

/** The real Euribor figures with one month's `field_e3` replaced, e.g. a feed that moved. */
function euriborJsonWith(effectiveMonth: string, fieldE3: string): string {
  const document = JSON.parse(EURIBOR_JSON_2026_11_30) as { data: { attributes: { field_e3: string; field_month: string } }[] };
  for (const item of document.data) {
    if (item.attributes.field_month === effectiveMonth) item.attributes.field_e3 = fieldE3;
  }
  return JSON.stringify(document);
}

/** A page of IGCP's Euribor endpoint listing `[month, field_e3]` items, with a next link if given. */
function euriborPage(items: [string, string][], next?: string): string {
  return JSON.stringify({
    data: items.map(([month, e3]) => ({ attributes: { field_e3: e3, field_month: month }, type: 'node--taxa_euribor' })),
    links: { self: { href: IGCP_EURIBOR_URL }, ...(next ? { next: { href: next } } : {}) },
  });
}

const NOW = () => new Date(Date.UTC(2026, 7, 6));
const AUGUST_2026 = new Date(Date.UTC(2026, 7, 1));

/** August 2026 in whole bps: Série F's published 2.474%, and D/E's 2.474% + the 1.00pp formula offset. */
const SERIE_F_BPS = 247;
const SERIE_DE_BPS = 347;

const ASSET_KEYS: Record<string, number> = { 'CA-SERIE-C': 11, 'CA-SERIE-D': 12, 'CA-SERIE-E': 13, 'CA-SERIE-F': 14 };
const WRITTEN_SERIES = ['CA-SERIE-F', 'CA-SERIE-D', 'CA-SERIE-E'];
const ALL_AGREED = { 'CA-SERIE-D': 'agreed', 'CA-SERIE-E': 'agreed', 'CA-SERIE-F': 'agreed' };

interface Harness {
  deps: CertificadoAforroRateSyncDeps;
  fetch: ReturnType<typeof vi.fn>;
  findSyncedMonths: ReturnType<typeof vi.fn>;
  upsert: ReturnType<typeof vi.fn>;
}

function htmlResponse(body: string) {
  return { ok: true, status: 200, text: () => Promise.resolve(body) };
}

function notFoundResponse() {
  return { ok: false, status: 404, text: () => Promise.resolve('') };
}

function serverErrorResponse() {
  return { ok: false, status: 503, text: () => Promise.resolve('') };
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

function fetchedUrls(fetch: ReturnType<typeof vi.fn>): string[] {
  return (fetch.mock.calls as [string][]).map(([url]) => url);
}

function makeHarness(
  options: {
    /** Further pages of IGCP's Euribor endpoint, by address. */
    euriborPages?: Record<string, string>;
    /** IGCP's Euribor endpoint; by default the real figures of 2026-11-30. */
    euriborResponse?: () => unknown;
    html?: string;
    /** The news listing's pages, by page number; past the last, an empty results block. */
    listingPages?: string[];
    listingResponse?: () => unknown;
    missingAssets?: string[];
    /** Announcement pages by address; an address not named here answers `pageResponse` or `html`. */
    pageResponse?: () => unknown;
    pages?: Record<string, string>;
    /** Rows already stored, by `<symbol> <YYYY-MM-01>`. */
    storedRows?: Record<string, { baseRateBps: number; source: string }>;
    /** Months whose Série F row exists; by default every month, so nothing is backfilled. */
    syncedMonths?: string[];
  } = {},
): Harness {
  const upsert = vi.fn().mockResolvedValue(undefined);

  const findSyncedMonths = vi.fn((_financialAssetKey: number, fromMonth: string) =>
    Promise.resolve(options.syncedMonths ?? monthsFrom(fromMonth)));
  const store: RateSyncStore = {
    findFinancialAssetKey: (symbol) =>
      Promise.resolve(options.missingAssets?.includes(symbol) ? undefined : ASSET_KEYS[symbol]),
    findRatePeriod: (financialAssetKey, effectiveMonth) => {
      const symbol = Object.entries(ASSET_KEYS).find(([, key]) => key === financialAssetKey)?.[0];
      return Promise.resolve(options.storedRows?.[`${symbol} ${effectiveMonth}`] as Awaited<ReturnType<RateSyncStore['findRatePeriod']>>);
    },
    findSyncedMonths,
    upsertRatePeriod: upsert,
  };

  const fetchImpl = vi.fn((url: string) => {
    const euriborPageBody = options.euriborPages?.[url];
    if (euriborPageBody !== undefined) return Promise.resolve(htmlResponse(euriborPageBody));
    if (url === IGCP_EURIBOR_URL) {
      return Promise.resolve(options.euriborResponse ? options.euriborResponse() : htmlResponse(EURIBOR_JSON_2026_11_30));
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
    deps: { fetch: fetchImpl as unknown as typeof fetch, now: NOW, store },
    fetch: fetchImpl,
    findSyncedMonths,
    upsert,
  };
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

/** The Sentry messages raised this run, with their tags. */
function sentryMessages() {
  return (sentry.captureMessage.mock.calls as [string, { fingerprint?: string[]; level?: string; tags?: Record<string, string> }][]).map(
    ([message, context]) => ({ message, ...context }),
  );
}

/** The warnings logged this run that are about IGCP's Euribor figures. */
function euriborWarnings(): unknown[] {
  return (logger.warn.mock.calls as [unknown, string][]).filter(([, message]) => message.includes('Euribor')).map(([context]) => context);
}

const JOB = pgBossJob<Record<string, never>>({});

beforeEach(() => {
  sentry.captureException.mockReset();
  sentry.captureMessage.mockReset();
  logger.warn.mockReset();
});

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

describe('IGCP page addressing', () => {
  it('builds the live announcement URL for the target month', () => {
    expect(buildAnnouncementUrl(AUGUST_2026)).toBe(
      'https://www.igcp.pt/pt/noticias/taxas-de-juro-dos-certificados-de-aforro-das-series-b-d-e-e-f-em-agosto-de-2026',
    );
    expect(buildAnnouncementUrl(new Date(Date.UTC(2026, 2, 1)))).toContain('em-março-de-2026');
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
    expect(fetchedUrls(fetch)).toEqual([buildAnnouncementListingUrl(0), buildAnnouncementListingUrl(1)]);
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

describe('Séries D/E base-rate derivation', () => {
  it("holds D/E's caps exactly 1.00pp above Série F's, which is what makes the offset exact when capped", () => {
    // min(x, 250) + 100 === min(x + 100, 350) only because the cap gap equals the formula gap.
    expect(assertCapOffsetIdentity()).toEqual({ ok: true });
    expect(CERTIFICADO_AFORRO_SERIES_CONSTANTS['CA-SERIE-F']?.capBps).toBe(250);
    for (const symbol of ['CA-SERIE-D', 'CA-SERIE-E']) {
      expect(CERTIFICADO_AFORRO_SERIES_CONSTANTS[symbol]?.capBps).toBe(350);
    }
  });
});

describe("IGCP's Euribor figures", () => {
  it('reads E3 for every month of the real endpoint, rounded to the third decimal of the percentage', () => {
    const figures = parseEuriborPage(EURIBOR_JSON_2026_11_30).figures;

    expect(Object.fromEntries(figures)).toEqual({
      '2026-03-01': 2012,
      '2026-04-01': 2138,
      '2026-05-01': 2195,
      '2026-06-01': 2215,
      '2026-07-01': 2356,
      '2026-08-01': 2474, // 0.024741
      '2026-09-01': 2518, // 0.025179
      '2026-10-01': 2634, // 0.026335: a half rounds up
      '2026-11-01': 2646, // 0.026464
      '2026-12-01': 2804, // 0.028037
    });
  });

  it('rounds exactly, half away from zero, and refuses anything but a plain decimal', () => {
    expect(euriborFractionToTenthBps('0.0250049')).toBe(2500);
    expect(euriborFractionToTenthBps('0.0250050')).toBe(2501);
    expect(euriborFractionToTenthBps('0.03')).toBe(3000);
    expect(euriborFractionToTenthBps('-0.005455')).toBe(-546);
    expect(euriborFractionToTenthBps('-0.000004')).toBe(0);
    for (const value of ['', 'abc', '2,474', '0.02e1', '.025']) expect(euriborFractionToTenthBps(value)).toBeNull();
  });

  it("gives the rates IGCP announced for every month it covers, from each series' legal formula", () => {
    // Série F as published in each month's announcement, and D/E as recorded in the reference
    // data (F + 1.00pp), in whole bps: March to August uncapped, September on at the caps.
    const announced: Record<string, { de: number; f: number }> = {
      '2026-03-01': { de: 301, f: 201 },
      '2026-04-01': { de: 314, f: 214 },
      '2026-05-01': { de: 320, f: 220 },
      '2026-06-01': { de: 322, f: 222 },
      '2026-07-01': { de: 336, f: 236 },
      '2026-08-01': { de: 347, f: 247 },
      '2026-09-01': { de: 350, f: 250 },
      '2026-10-01': { de: 350, f: 250 },
      '2026-11-01': { de: 350, f: 250 },
      '2026-12-01': { de: 350, f: 250 },
    };

    for (const [month, e3] of parseEuriborPage(EURIBOR_JSON_2026_11_30).figures) {
      expect({
        de: [tenthBpsToBps(expectedBaseRateTenthBps('CA-SERIE-D', e3)), tenthBpsToBps(expectedBaseRateTenthBps('CA-SERIE-E', e3))],
        f: tenthBpsToBps(expectedBaseRateTenthBps('CA-SERIE-F', e3)),
        month,
      }).toEqual({ de: [announced[month]?.de, announced[month]?.de], f: announced[month]?.f, month });
    }
  });

  it('floors every series at 0%, after the 1.00pp margin for D and E', () => {
    expect(expectedBaseRateTenthBps('CA-SERIE-F', -500)).toBe(0);
    expect(expectedBaseRateTenthBps('CA-SERIE-D', -500)).toBe(500);
    expect(expectedBaseRateTenthBps('CA-SERIE-E', -1500)).toBe(0);
  });

  it('throws on a non-empty list without one readable figure, but not on an empty list', () => {
    const renamed = JSON.stringify({ data: [{ attributes: { field_e3_media: '0.026464', field_month: '2026-11-01' } }] });

    expect(() => parseEuriborPage(renamed)).toThrow(/no readable figure/);
    expect(parseEuriborPage('{"data":[]}').figures.size).toBe(0);
  });

  it('reads the next page link in either JSON:API form', () => {
    const next = 'https://www.igcp.pt/pt/jsonapi/node/taxa_euribor?page%5Boffset%5D=50';

    expect(parseEuriborPage(EURIBOR_JSON_2026_11_30).next).toBeUndefined();
    expect(parseEuriborPage(euriborPage([['2026-11-01', '0.026464']], next)).next).toBe(next);
    expect(parseEuriborPage(JSON.stringify({ data: [], links: { next } })).next).toBe(next);
  });

  it('leaves out a month listed twice with different figures, and throws on a body that is not the document', () => {
    const document = JSON.parse(EURIBOR_JSON_2026_11_30) as { data: unknown[] };
    const twice = JSON.stringify({ data: [...document.data, { attributes: { field_e3: '0.030000', field_month: '2026-11-01' } }] });

    expect(parseEuriborPage(twice).figures.has('2026-11-01')).toBe(false);
    expect(parseEuriborPage(twice).figures.get('2026-10-01')).toBe(2634);
    expect(() => parseEuriborPage('<!DOCTYPE html><html></html>')).toThrow();
    expect(() => parseEuriborPage('{"errors":[]}')).toThrow();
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

  it('stamps the row as read from IGCP on insert and update', () => {
    const query = buildRateUpsertQuery(
      db,
      { baseRateBps: 247, effectiveMonth: '2026-08-01', financialAssetKey: 42 },
      new Date(Date.UTC(2026, 7, 6)),
    ).compile();

    expect(query.parameters.filter((parameter) => parameter === 'IGCP_PDF_SCRAPE')).toHaveLength(2);
  });
});

describe('handleCertificadoAforroRateSyncAutoJob', () => {
  // --- AGREEMENT: the scraped rate matches the formula on IGCP's E3. Written as before. ---
  it("writes F, D and E when the scraped rate agrees with IGCP's Euribor figure", async () => {
    const { deps, fetch, upsert } = makeHarness();

    const result = await handleCertificadoAforroRateSyncAutoJob(JOB, deps);

    expect(result.outcome).toBe('completed');
    expect(result.euriborChecks).toEqual(ALL_AGREED);
    expect(result.written).toEqual(WRITTEN_SERIES);
    // F stores the published figure; D/E store it + the 1.00pp formula offset.
    expect(writtenRates(upsert)).toEqual({ 'CA-SERIE-D': SERIE_DE_BPS, 'CA-SERIE-E': SERIE_DE_BPS, 'CA-SERIE-F': SERIE_F_BPS });
    for (const call of upsert.mock.calls) {
      expect(call[0]).toMatchObject({ effectiveMonth: '2026-08-01' });
    }
    expect(fetchedUrls(fetch).filter((url) => url === IGCP_EURIBOR_URL)).toHaveLength(1);
    expect(sentry.captureException).not.toHaveBeenCalled();
    expect(sentry.captureMessage).not.toHaveBeenCalled();
    expect(euriborWarnings()).toEqual([]);
  });

  it('never writes Série C, whose rate IGCP does not publish', async () => {
    const { deps, upsert } = makeHarness();

    const result = await handleCertificadoAforroRateSyncAutoJob(JOB, deps);

    expect(result.written).not.toContain('CA-SERIE-C');
    expect(writtenRates(upsert)).not.toHaveProperty('CA-SERIE-C');
  });

  it("agrees at the caps: November 2026's 2,500% against an E3 of 2.6464%", async () => {
    const { deps, upsert } = makeHarness({ html: NOVEMBER_2026_HTML });

    const result = await handleCertificadoAforroRateSyncAutoJob(JOB, { ...deps, now: () => new Date(Date.UTC(2026, 10, 17)) });

    expect(result.euriborChecks).toEqual(ALL_AGREED);
    expect(writtenRates(upsert)).toEqual({ 'CA-SERIE-D': 350, 'CA-SERIE-E': 350, 'CA-SERIE-F': 250 });
    expect(sentry.captureMessage).not.toHaveBeenCalled();
  });

  // --- DISAGREEMENT: evidence the scrape is wrong, so nothing of it is written, and it alerts. ---
  it.each([
    ['a page that reads 1pp low', { html: announcementHtml('agosto', 2026, '1,474%') }],
    ['an E3 1pp below the page', { euriborResponse: () => htmlResponse(euriborJsonWith('2026-08-01', '0.014741')) }],
  ])('writes nothing and alerts once per series for %s', async (_label, options) => {
    const { deps, upsert } = makeHarness(options);

    const result = await handleCertificadoAforroRateSyncAutoJob(JOB, deps);

    expect(result.outcome).toBe('completed');
    expect(result.euriborChecks).toEqual({ 'CA-SERIE-D': 'disagreed', 'CA-SERIE-E': 'disagreed', 'CA-SERIE-F': 'disagreed' });
    expect(result.written).toEqual([]);
    expect(upsert).not.toHaveBeenCalled();
    expect(sentryMessages().map(({ tags }) => tags)).toEqual(
      WRITTEN_SERIES.map((series) => ({ job: 'certificado-aforro-rate-sync', series, stage: 'cross-check-mismatch' })),
    );
    // One issue per series and month, folding the daily runs that re-read the same figure.
    expect(sentryMessages().map(({ fingerprint, level }) => ({ fingerprint, level }))).toEqual(
      WRITTEN_SERIES.map((series) => ({ fingerprint: ['certificado-aforro-rate-sync', 'cross-check-mismatch', series, '2026-08-01'], level: 'warning' })),
    );
  });

  it('names the row an earlier unchecked run stored for the month, and leaves it alone', async () => {
    const { deps, upsert } = makeHarness({
      html: announcementHtml('agosto', 2026, '1,474%'),
      storedRows: {
        'CA-SERIE-D 2026-08-01': { baseRateBps: 347, source: 'MANUAL_OVERRIDE' },
        'CA-SERIE-F 2026-08-01': { baseRateBps: 250, source: 'IGCP_PDF_SCRAPE' },
      },
    });

    await handleCertificadoAforroRateSyncAutoJob(JOB, deps);

    expect(upsert).not.toHaveBeenCalled();
    const bySeries = new Map(
      (sentry.captureMessage.mock.calls as [string, { extra: Record<string, unknown>; tags: Record<string, string> }][]).map(
        ([message, { extra, tags }]) => [tags['series'], { extra, message }],
      ),
    );
    expect(bySeries.get('CA-SERIE-F')?.message).toMatch(/250bps row already stored for 2026-08-01 was written without this check/u);
    expect(bySeries.get('CA-SERIE-F')?.extra).toMatchObject({ storedRateBps: 250, storedSource: 'IGCP_PDF_SCRAPE' });
    // A hand-entered row is not the sync's, so the alert does not call it unchecked.
    expect(bySeries.get('CA-SERIE-D')?.message).not.toMatch(/already stored/u);
    expect(bySeries.get('CA-SERIE-D')?.extra).toMatchObject({ storedRateBps: 347, storedSource: 'MANUAL_OVERRIDE' });
    expect(bySeries.get('CA-SERIE-E')?.extra).toMatchObject({ storedRateBps: undefined });
  });

  it('withholds D and E alone when only their derivation is wrong: a negative E3 that F floors at 0%', async () => {
    // F publishes max(E3, 0) = 0.000%, so F's figure + 1.00pp is 1.00%, while D/E's legal base is
    // max(E3 + 1.00, 0) = 0.50%. Writing 100bps would overstate every D/E lot.
    const { deps, upsert } = makeHarness({
      euriborResponse: () => htmlResponse(euriborJsonWith('2026-08-01', '-0.005000')),
      html: announcementHtml('agosto', 2026, '0,000%'),
    });

    const result = await handleCertificadoAforroRateSyncAutoJob(JOB, deps);

    expect(result.euriborChecks).toEqual({ 'CA-SERIE-D': 'disagreed', 'CA-SERIE-E': 'disagreed', 'CA-SERIE-F': 'agreed' });
    expect(writtenRates(upsert)).toEqual({ 'CA-SERIE-F': 0 });
    expect(sentryMessages().map(({ tags }) => tags?.['series'])).toEqual(['CA-SERIE-D', 'CA-SERIE-E']);
  });

  it('agrees within the last published digit, and not beyond it', async () => {
    const within = makeHarness({ html: announcementHtml('agosto', 2026, '2,475%') });
    const beyond = makeHarness({ html: announcementHtml('agosto', 2026, '2,476%') });

    const agreed = await handleCertificadoAforroRateSyncAutoJob(JOB, within.deps);
    const disagreed = await handleCertificadoAforroRateSyncAutoJob(JOB, beyond.deps);

    expect(agreed.euriborChecks['CA-SERIE-F']).toBe('agreed');
    expect(disagreed.euriborChecks['CA-SERIE-F']).toBe('disagreed');
  });

  // --- UNAVAILABLE: the check could not run. Not evidence about the rate: written as before the
  // check existed, with one warning for the run. ---
  describe.each([
    ['answers an error', () => serverErrorResponse()],
    ['cannot be reached', () => { throw new TypeError('fetch failed'); }],
    ['answers something other than its JSON', () => htmlResponse('<!DOCTYPE html><html><body>Manutenção</body></html>')],
    ['lists items without one readable figure', () => htmlResponse(JSON.stringify({ data: [{ attributes: { field_e3: '2,6464%', field_month: '2026-11-01' } }] }))],
  ])('when the Euribor endpoint %s', (_label, euriborResponse) => {
    it('writes every month unchecked and warns once for the run', async () => {
      const { deps, fetch, upsert } = makeHarness({
        euriborResponse,
        pages: { [NOVEMBER_2026_URL]: NOVEMBER_2026_HTML, [OCTOBER_2026_URL]: OCTOBER_2026_ANNOUNCEMENT_HTML },
        syncedMonths: monthsFrom('2025-11-01', BACKFILL_MONTHS).filter((month) => month !== '2026-10-01'),
      });

      const result = await handleCertificadoAforroRateSyncAutoJob(JOB, { ...deps, now: () => new Date(Date.UTC(2026, 10, 30)) });

      const unavailable = { 'CA-SERIE-D': 'unavailable', 'CA-SERIE-E': 'unavailable', 'CA-SERIE-F': 'unavailable' };
      expect(result.euriborChecks).toEqual(unavailable);
      expect(result.backfill.map(({ euriborChecks }) => euriborChecks)).toEqual([unavailable]);
      expect(writtenRates(upsert, '2026-11-01')).toEqual({ 'CA-SERIE-D': 350, 'CA-SERIE-E': 350, 'CA-SERIE-F': 250 });
      expect(writtenRates(upsert, '2026-10-01')).toEqual({ 'CA-SERIE-D': 350, 'CA-SERIE-E': 350, 'CA-SERIE-F': 250 });
      expect(fetchedUrls(fetch).filter((url) => url === IGCP_EURIBOR_URL)).toHaveLength(1);
      expect(euriborWarnings()).toHaveLength(1);
      // One Sentry warning, fingerprinted so that daily runs fold into one issue.
      expect(sentryMessages()).toEqual([
        expect.objectContaining({ fingerprint: ['certificado-aforro-rate-sync', 'euribor-unavailable'], level: 'warning' }),
      ]);
      expect(sentry.captureException).not.toHaveBeenCalled();
    });
  });

  // --- NO FIGURE: the endpoint starts at March 2026. Earlier months are written as before. ---
  it('writes a month the endpoint has no figure for, with one warning', async () => {
    const { deps, upsert } = makeHarness({ html: announcementHtml('fevereiro', 2026, '2,047%') });

    const result = await handleCertificadoAforroRateSyncAutoJob(JOB, { ...deps, now: () => new Date(Date.UTC(2026, 1, 6)) });

    expect(result.euriborChecks).toEqual({ 'CA-SERIE-D': 'no-figure', 'CA-SERIE-E': 'no-figure', 'CA-SERIE-F': 'no-figure' });
    expect(writtenRates(upsert)).toEqual({ 'CA-SERIE-D': 305, 'CA-SERIE-E': 305, 'CA-SERIE-F': 205 });
    expect(euriborWarnings()).toEqual([expect.objectContaining({ months: ['2026-02-01'] })]);
    expect(sentry.captureMessage).not.toHaveBeenCalled();
  });

  it('warns once for every month of a run the endpoint does not cover, and checks the ones it does', async () => {
    const BEFORE_MARCH = ['2026-01-01', '2026-02-01'];
    const { deps, upsert } = makeHarness({
      pages: {
        [buildAnnouncementUrl(new Date(Date.UTC(2026, 0, 1)))]: announcementHtml('janeiro', 2026, '2,027%'),
        [buildAnnouncementUrl(new Date(Date.UTC(2026, 1, 1)))]: announcementHtml('fevereiro', 2026, '2,047%'),
        [NOVEMBER_2026_URL]: NOVEMBER_2026_HTML,
      },
      syncedMonths: monthsFrom('2025-11-01', BACKFILL_MONTHS).filter((month) => !BEFORE_MARCH.includes(month)),
    });

    const result = await handleCertificadoAforroRateSyncAutoJob(JOB, { ...deps, now: () => new Date(Date.UTC(2026, 10, 30)) });

    expect(result.euriborChecks).toEqual(ALL_AGREED);
    expect(result.backfill.map(({ effectiveMonth, euriborChecks }) => [effectiveMonth, euriborChecks['CA-SERIE-F']])).toEqual([
      ['2026-01-01', 'no-figure'],
      ['2026-02-01', 'no-figure'],
    ]);
    expect(writtenRates(upsert, '2026-01-01')).toEqual({ 'CA-SERIE-D': 303, 'CA-SERIE-E': 303, 'CA-SERIE-F': 203 });
    expect(euriborWarnings()).toEqual([expect.objectContaining({ months: BEFORE_MARCH })]);
    expect(sentry.captureMessage).not.toHaveBeenCalled();
  });

  describe('when a month from March 2026 on still has no Euribor figure', () => {
    const january2027 = (day: number) => () => new Date(Date.UTC(2027, 0, day, 5));
    const missingJanuary = () => makeHarness({ html: announcementHtml('janeiro', 2027, '2,500%') });

    it('only logs before the overdue day: IGCP may not have posted it yet', async () => {
      const { deps, upsert } = missingJanuary();

      const result = await handleCertificadoAforroRateSyncAutoJob(JOB, { ...deps, now: january2027(ANNOUNCEMENT_OVERDUE_DAY - 1) });

      expect(result.euriborChecks['CA-SERIE-F']).toBe('no-figure');
      expect(writtenRates(upsert)).toEqual({ 'CA-SERIE-D': 350, 'CA-SERIE-E': 350, 'CA-SERIE-F': 250 });
      expect(euriborWarnings()).toEqual([expect.objectContaining({ months: ['2027-01-01'] })]);
      expect(sentry.captureMessage).not.toHaveBeenCalled();
    });

    it('raises one Sentry warning for the month from the overdue day on, however many runs see it', async () => {
      const { deps } = missingJanuary();

      await handleCertificadoAforroRateSyncAutoJob(JOB, { ...deps, now: january2027(ANNOUNCEMENT_OVERDUE_DAY) });
      await handleCertificadoAforroRateSyncAutoJob(JOB, { ...deps, now: january2027(ANNOUNCEMENT_OVERDUE_DAY + 5) });

      expect(sentryMessages().map(({ fingerprint, level }) => ({ fingerprint, level }))).toEqual([
        { fingerprint: ['certificado-aforro-rate-sync', 'euribor-no-figure', '2027-01-01'], level: 'warning' },
        { fingerprint: ['certificado-aforro-rate-sync', 'euribor-no-figure', '2027-01-01'], level: 'warning' },
      ]);
    });
  });

  describe("across the Euribor endpoint's pages", () => {
    const PAGE_2 = 'https://www.igcp.pt/pt/jsonapi/node/taxa_euribor?page%5Boffset%5D=50';
    const PAGE_3 = 'https://www.igcp.pt/pt/jsonapi/node/taxa_euribor?page%5Boffset%5D=100';
    const PAGE_4 = 'https://www.igcp.pt/pt/jsonapi/node/taxa_euribor?page%5Boffset%5D=150';

    it("follows the next link to the month's figure", async () => {
      const { deps, fetch } = makeHarness({
        euriborPages: { [PAGE_2]: euriborPage([['2026-08-01', '0.024741']]) },
        euriborResponse: () => htmlResponse(euriborPage([['2026-09-01', '0.025179']], PAGE_2)),
      });

      const result = await handleCertificadoAforroRateSyncAutoJob(JOB, deps);

      expect(result.euriborChecks).toEqual(ALL_AGREED);
      expect(fetchedUrls(fetch).filter((url) => url.includes('jsonapi'))).toEqual([IGCP_EURIBOR_URL, PAGE_2]);
      expect(sentry.captureMessage).not.toHaveBeenCalled();
    });

    it('stops reading once the months it needs are found', async () => {
      const { deps, fetch } = makeHarness({ euriborResponse: () => htmlResponse(euriborPage([['2026-08-01', '0.024741']], PAGE_2)) });

      const result = await handleCertificadoAforroRateSyncAutoJob(JOB, deps);

      expect(result.euriborChecks).toEqual(ALL_AGREED);
      expect(fetchedUrls(fetch)).not.toContain(PAGE_2);
    });

    it('counts a month still beyond the pages it follows as unavailable, not as missing', async () => {
      const { deps, fetch, upsert } = makeHarness({
        euriborPages: {
          [PAGE_2]: euriborPage([['2026-10-01', '0.026335']], PAGE_3),
          [PAGE_3]: euriborPage([['2026-09-01', '0.025179']], PAGE_4),
        },
        euriborResponse: () => htmlResponse(euriborPage([['2026-11-01', '0.026464']], PAGE_2)),
      });

      const result = await handleCertificadoAforroRateSyncAutoJob(JOB, deps);

      expect(result.euriborChecks).toEqual({ 'CA-SERIE-D': 'unavailable', 'CA-SERIE-E': 'unavailable', 'CA-SERIE-F': 'unavailable' });
      expect(writtenRates(upsert)).toEqual({ 'CA-SERIE-D': SERIE_DE_BPS, 'CA-SERIE-E': SERIE_DE_BPS, 'CA-SERIE-F': SERIE_F_BPS });
      expect(fetchedUrls(fetch)).not.toContain(PAGE_4);
      expect(sentryMessages()).toEqual([expect.objectContaining({ fingerprint: ['certificado-aforro-rate-sync', 'euribor-unavailable'] })]);
    });

    it('never follows a next link off IGCP', async () => {
      const elsewhere = 'https://example.test/jsonapi/node/taxa_euribor?page%5Boffset%5D=50';
      const { deps, fetch } = makeHarness({ euriborResponse: () => htmlResponse(euriborPage([['2026-11-01', '0.026464']], elsewhere)) });

      const result = await handleCertificadoAforroRateSyncAutoJob(JOB, deps);

      expect(result.euriborChecks['CA-SERIE-F']).toBe('unavailable');
      expect(fetchedUrls(fetch)).not.toContain(elsewhere);
    });
  });

  it('does not read the Euribor figures when no month reaches the check', async () => {
    const { deps, fetch } = makeHarness({ pageResponse: notFoundResponse });

    await handleCertificadoAforroRateSyncAutoJob(JOB, deps);

    expect(fetchedUrls(fetch)).not.toContain(IGCP_EURIBOR_URL);
  });

  it('treats a 404 before the overdue day as not-yet-published: no writes, no Sentry noise', async () => {
    const { deps, upsert } = makeHarness({ pageResponse: notFoundResponse });

    const result = await handleCertificadoAforroRateSyncAutoJob(JOB, deps);

    expect(result).toEqual({ backfill: [], euriborChecks: {}, outcome: 'not-published', written: [] });
    expect(upsert).not.toHaveBeenCalled();
    expect(sentry.captureException).not.toHaveBeenCalled();
    expect(sentry.captureMessage).not.toHaveBeenCalled();
  });

  it('alerts and writes nothing when the page fetch fails for any other reason', async () => {
    const { deps, upsert } = makeHarness({ pageResponse: serverErrorResponse });

    const result = await handleCertificadoAforroRateSyncAutoJob(JOB, deps);

    expect(result).toEqual({ backfill: [], euriborChecks: {}, outcome: 'fetch-failed', written: [] });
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
  // figure is already clamped to it, so anything above means we parsed the wrong number.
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

  it('alerts instead of writing when a series has no FinancialAsset row', async () => {
    const { deps, upsert } = makeHarness({ missingAssets: ['CA-SERIE-E'] });

    const result = await handleCertificadoAforroRateSyncAutoJob(JOB, deps);

    expect(result.written).toEqual(['CA-SERIE-F', 'CA-SERIE-D']);
    expect(upsert).toHaveBeenCalledTimes(2);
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

    expect(result.written).toEqual(['CA-SERIE-D', 'CA-SERIE-E']);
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
      { effectiveMonth: '2026-10-01', euriborChecks: ALL_AGREED, outcome: 'completed', written: WRITTEN_SERIES },
    ]);
    expect(writtenRates(upsert, '2026-10-01')).toEqual({ 'CA-SERIE-D': 350, 'CA-SERIE-E': 350, 'CA-SERIE-F': 250 });
    const fetched = fetchedUrls(fetch);
    expect(fetched).toContain(OCTOBER_2026_URL);
    expect(fetched).not.toContain(buildAnnouncementUrl(new Date(Date.UTC(2026, 9, 1))));
    // The current month goes first, so a long backfill can never cost it.
    expect(fetched.indexOf(NOVEMBER_2026_URL)).toBeLessThan(fetched.indexOf(OCTOBER_2026_URL));
    expect((upsert.mock.calls[0]?.[0] as { effectiveMonth: string }).effectiveMonth).toBe('2026-11-01');
    // One read of the Euribor figures serves every month of the run.
    expect(fetched.filter((url) => url === IGCP_EURIBOR_URL)).toHaveLength(1);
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
    expect(writtenRates(synced.upsert)).toEqual({ 'CA-SERIE-D': 350, 'CA-SERIE-E': 350, 'CA-SERIE-F': 250 });
  });

  it("never reads a page for another month as this month's, though its body names this month", async () => {
    // The real November 2026 page's body says "em novembro de 2025 foi fixada em 2,500%".
    const NOVEMBER_2025_URL = 'https://www.igcp.pt/pt/noticias/taxas-de-juro-dos-certificados-de-aforro-das-series-b-d-e-e-f-em-novembro-de-2025';
    const { deps, upsert } = makeHarness({
      pages: { [NOVEMBER_2025_URL]: NOVEMBER_2026_HTML, [NOVEMBER_2026_URL]: NOVEMBER_2026_HTML },
      syncedMonths: EVERY_EARLIER_MONTH.filter((month) => month !== '2025-11-01'),
    });

    const result = await handleCertificadoAforroRateSyncAutoJob(JOB, { ...deps, now: NOVEMBER_30 });

    expect(result.backfill).toEqual([{ effectiveMonth: '2025-11-01', euriborChecks: {}, outcome: 'parse-failed', written: [] }]);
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
    const { deps, upsert } = makeHarness({ listingResponse: serverErrorResponse });

    const result = await handleCertificadoAforroRateSyncAutoJob(JOB, deps);

    expect(result.outcome).toBe('completed');
    expect(writtenRates(upsert)['CA-SERIE-F']).toBe(SERIE_F_BPS);
  });

  describe(`when the month's announcement is still missing on day ${ANNOUNCEMENT_OVERDUE_DAY}`, () => {
    const december = (day: number) => () => new Date(Date.UTC(2026, 11, day, 5));
    const missingDecember = () => makeHarness({ pageResponse: notFoundResponse });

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
      expect(sentryMessages()).toHaveLength(2);
      // Same fingerprint every day: Sentry folds the runs into one issue for the month.
      expect(new Set(sentryMessages().map(({ fingerprint }) => JSON.stringify(fingerprint)))).toEqual(
        new Set([JSON.stringify(['certificado-aforro-rate-sync', 'announcement-missing', '2026-12-01'])]),
      );
      expect(sentryMessages().every(({ level }) => level === 'warning')).toBe(true);
    });

    it('reports an earlier month that never synced and cannot be found, under its own month', async () => {
      const { deps } = makeHarness({
        pageResponse: notFoundResponse,
        pages: { [NOVEMBER_2026_URL]: NOVEMBER_2026_HTML },
        syncedMonths: EVERY_EARLIER_MONTH.filter((month) => month !== '2026-09-01'),
      });

      const result = await handleCertificadoAforroRateSyncAutoJob(JOB, { ...deps, now: NOVEMBER_30 });

      expect(result.outcome).toBe('completed');
      expect(result.backfill).toEqual([{ effectiveMonth: '2026-09-01', euriborChecks: {}, outcome: 'announcement-missing', written: [] }]);
      expect(sentryMessages().map(({ fingerprint }) => fingerprint?.at(-1))).toEqual(['2026-09-01']);
    });
  });
});
