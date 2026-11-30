import * as Sentry from '@sentry/node';
import { type Kysely, sql } from 'kysely';
import type { Job } from 'pg-boss';

import { DI } from '@app/database/di';
import { type SqlDatabase, sqlQuery } from '@app/database/sql';
import {
  announcementPageMonth,
  buildAnnouncementUrl,
  findAnnouncementUrls,
  IGCP_NEWS_LISTING_URL,
  IGCP_ORIGIN,
  PT_MONTHS,
  toEffectiveMonth,
} from '@app/jobs/certificado-aforro-announcement';
import { CertificadoAforroRateSource } from '@entity/CertificadoAforroRatePeriod';
import { CERTIFICADO_AFORRO_SERIES_CONSTANTS } from '@service/portfolio/certificado-aforro-calculation.service';
import logger from '@utils/logger';

/**
 * Certificados de Aforro monthly base-rate ingestion.
 *
 * === What IGCP publishes (re-checked live against igcp.pt on 2026-11-30) ===
 *
 * One news page per month, e.g.
 *   https://www.igcp.pt/pt/noticias/taxas-de-juro-dos-certificados-de-aforro-das-series-b-d-e-e-f-em-agosto-de-2026
 * Its address is not predictable (October 2026's is `…-em-outubro-2026`, without the "de"), so the
 * page is looked up on IGCP's news listing; see `certificado-aforro-announcement.ts`. The page holds
 * exactly ONE machine-readable rate, in a fixed sentence:
 *      "A taxa de juro bruta para novas subscrições de Certificados de Aforro, Série F,
 *       em agosto de 2026 foi fixada em 2,474%."
 * That is the *new-subscription* gross rate for Série F — holding-year 1, where the loyalty premium
 * is still zero — so it IS the month's Série F base rate.
 *
 * IGCP also publishes the monthly Euribor figure the base rates are computed from, as JSON
 * (`IGCP_EURIBOR_URL`): the series its own rate simulator on the Certificados de Aforro page reads.
 * It starts at March 2026. The per-series rate tables (`Taxa_Anual_<série>+PP.pdf`) that used to
 * cross-check the derived rates stopped in August 2026, so that check is gone and this one replaces
 * it for every series the worker writes.
 *
 * === The legal formulas (`BASE_RATE_FORMULAS`) ===
 *
 * Each series' base rate is fixed on the antepenultimate business day of a month, for the month
 * after, from E3 — "a média dos valores da Euribor a três meses observados nos dez dias úteis
 * anteriores, sendo o resultado arredondado à terceira casa decimal":
 *
 *   Série F     base = E3          , cap 2.50%, floor 0%   Portaria 149-A/2023, annex (technical sheet);
 *                                                          IGCP's Série F technical sheet
 *   Séries D, E base = E3 + 1.00pp , cap 3.50%, floor 0%   Portaria 17-B/2015 (D) and 329-A/2017 (E);
 *                                                          IGCP's Série D and Série E technical sheets
 *
 * Technical sheets: https://www.igcp.pt/pt/aforristas/produtos-de-aforro/certificados-de-aforro/ficha-tecnica-certificados-de-aforro-serie-f,
 * https://www.igcp.pt/pt/ficha-tecnica-certificados-de-aforro-serie-d and
 * https://www.igcp.pt/pt/ficha-tecnica-certificados-de-aforro-serie-e (all read 2026-11-30). IGCP's
 * simulator computes the same: `min(teto, max(0, e3 + 0.01))` for D and E, `min(teto, max(0, e3))`
 * for F, with `tetos = { D: 0.035, E: 0.035, F: 0.025 }`.
 *
 * === Série C is not written ===
 *
 * Série C is named neither in the announcements nor in the simulator, and IGCP's own tables show it
 * never followed Série D's formula. The sync used to write it at D's derived rate; it no longer
 * does, so C is left unprovisioned rather than valued at a rate nobody published.
 *
 * === Séries D/E's base rate is F's base rate PLUS 1.00pp ===
 *
 * The scraped sentence gives Série F's base, so D and E's is that figure + 100bps. That stays exact
 * when F is pinned at its 2.50% cap, because the caps differ by the same 100bps as the formulas and
 * `min(x, c) + k` equals `min(x + k, c + k)`:
 *
 *   scraped + 100bps = min(E3, 250) + 100 = min(E3 + 100, 350) = D/E's capped base
 *
 * `assertCapOffsetIdentity` guards that at run time. The floor does NOT commute: were E3 ever below
 * 0%, F would publish 0.000% while D/E's base would be max(E3 + 1.00, 0) — less than 1.00%. The
 * Euribor check catches exactly that case: the derived figure disagrees with the formula, so it is
 * withheld and alerted on rather than written.
 *
 * === The Euribor check ===
 *
 * For every series written, the rate about to be written is compared with the legal formula applied
 * to IGCP's E3 for the month. Three outcomes, kept apart:
 *
 * - `agreed` — within `EURIBOR_CHECK_TOLERANCE_TENTH_BPS`: the rate is written.
 * - `disagreed` — the figures differ (a parse that read the wrong number, a wrong month, a broken
 *   formula assumption). That series is not written for the month, and the run alerts, one Sentry
 *   issue per series and month, naming any row an earlier unchecked run already stored.
 * - `unavailable` — the endpoint could not be read, lists items without one readable figure, or
 *   leaves a needed month beyond the pages followed. One fingerprinted Sentry warning.
 * - `no-figure` — the endpoint has no figure for the month. Before March 2026 that is by nature (the
 *   series starts there); from March 2026 on, a month still without one from the
 *   `ANNOUNCEMENT_OVERDUE_DAY` on is a Sentry warning for that month.
 *
 *   Neither says anything about the rate, which is written unchecked, as before the check existed,
 *   with one log warning for the run.
 *
 * === Precision ===
 *
 * IGCP publishes three decimal places ("2,474%"), i.e. tenths of a basis point, but
 * `base_rate_bps` is a plain INTEGER column of whole basis points. Rates are therefore carried as
 * *tenths of a basis point* (2.474% -> 2474), so that comparisons are exact, and rounded half-up to
 * whole bps only when written. Rounding (not truncating) is deliberate: truncation is a systematic
 * downward bias of up to 1bp a month; rounding is unbiased and bounded at 0.5bp.
 */

const JOB_NAME = 'certificado-aforro-rate-sync';

/**
 * IGCP's monthly Euribor figures, newest first, with only the two fields the check reads. JSON:API
 * pages at 50 items, so newest-first keeps every month the sync looks back on (thirteen) on the
 * first page. The address without `/pt` answers a redirect to this one.
 */
export const IGCP_EURIBOR_URL = `${IGCP_ORIGIN}/pt/jsonapi/node/taxa_euribor?sort=-field_month&fields%5Bnode--taxa_euribor%5D=field_month%2Cfield_e3`;

/**
 * The first month IGCP's Euribor figures cover. An earlier month has no figure by nature; a later
 * one without a figure is a gap in IGCP's feed, reported once it is overdue.
 */
export const EURIBOR_FIRST_MONTH = '2026-03-01';
/** How many pages of `IGCP_EURIBOR_URL` a run follows through `links.next`. */
const EURIBOR_MAX_PAGES = 3;

/**
 * `fetch` with no signal waits forever, and this job runs at `batchSize: 1` with `retryLimit: 0`:
 * one stalled socket on a government site would hold the queue's only slot until the process
 * restarted. Generous enough for a slow public site, bounded either way.
 */
const IGCP_FETCH_TIMEOUT_MS = 30_000;

const SERIE_F_SYMBOL = 'CA-SERIE-F';
/** The series written from E3 + 1.00pp, derived from Série F's published figure. */
const DERIVED_SERIES = ['CA-SERIE-D', 'CA-SERIE-E'] as const;
type CheckedSymbol = (typeof DERIVED_SERIES)[number] | typeof SERIE_F_SYMBOL;

/**
 * Provenance stamped on every row the sync writes. The label predates the Euribor check: it now
 * means "read from IGCP's monthly announcement", whichever check confirmed it.
 */
const RATE_SOURCE_SCRAPED = CertificadoAforroRateSource.IGCP_PDF_SCRAPE;

/** D/E's formula is `E3 + 1.00pp` where F's is `E3` alone: 1.00pp = 100bps = 1000 tenths of a bp. */
const DE_FORMULA_OFFSET_TENTH_BPS = 1000;

/**
 * The base-rate formula of each series the sync writes, `min(cap, max(floor, round3(E3) + margin))`,
 * in tenths of a basis point. Sources in the module docblock: Portaria 149-A/2023 and IGCP's Série F
 * technical sheet for F; Portarias 17-B/2015 and 329-A/2017 and IGCP's Série D and E technical
 * sheets for D and E ("E3+1% … não poderá resultar uma taxa base superior a 3,5%, nem inferior a 0%").
 */
const BASE_RATE_FORMULAS: Record<CheckedSymbol, { capTenthBps: number; floorTenthBps: number; marginTenthBps: number }> = {
  'CA-SERIE-D': { capTenthBps: 3500, floorTenthBps: 0, marginTenthBps: DE_FORMULA_OFFSET_TENTH_BPS },
  'CA-SERIE-E': { capTenthBps: 3500, floorTenthBps: 0, marginTenthBps: DE_FORMULA_OFFSET_TENTH_BPS },
  'CA-SERIE-F': { capTenthBps: 2500, floorTenthBps: 0, marginTenthBps: 0 },
};

/**
 * How far a rate may sit from the formula's and still agree: one tenth of a basis point (0.001pp),
 * the last digit IGCP publishes, to absorb a rounding difference between its average and ours.
 * An off-by-a-percentage-point parse is 1000 tenths away.
 */
const EURIBOR_CHECK_TOLERANCE_TENTH_BPS = 1;

/**
 * A parse that finds *a* number but not the *right* number must fail loudly rather than write
 * garbage. The upper bound is the series' own legal cap: IGCP's published figure is already
 * clamped to it, so anything above it means we parsed the wrong number (or our cap constant is
 * wrong) — both worth an alert.
 */
const SANITY_MIN_BPS = 0;
/** Only used if a series' cap constant is somehow missing — see `sanityMaxBpsFor`. */
const SANITY_MAX_FALLBACK_BPS = 1000;

const TENTH_BPS_PER_BPS = 10;
const PERCENT_TO_TENTH_BPS = 1000;

/**
 * How far back a run fills in months that never synced. A month whose Série F row is missing is
 * fetched again from its own announcement on every run until it lands, so a month the lookup once
 * missed (October 2026) is filled by the next run after a fix, with no manual step.
 * Bounded so a fresh database, or a long outage, costs at most a year of announcements a run.
 */
export const BACKFILL_MONTHS = 12;

/**
 * IGCP posts the month's announcement in the last days of the month before. From this day of the
 * month on, an announcement that still cannot be found is reported rather than treated as "not
 * published yet": that is how October 2026 went missing for a whole month without an alert.
 */
export const ANNOUNCEMENT_OVERDUE_DAY = 10;

export interface CertificadoAforroRateSyncDeps {
  fetch?: typeof fetch;
  now?: () => Date;
  store?: RateSyncStore;
}

/**
 * A series' Euribor check for a month. `disagreed` withholds the write and alerts; the other three
 * write. `unavailable` (the endpoint could not be read) and `no-figure` (it has no figure for the
 * month) are not evidence about the rate, so they are not collapsed into `disagreed`.
 */
export type EuriborCheckStatus = 'agreed' | 'disagreed' | 'no-figure' | 'unavailable';

export interface MonthSyncResult {
  /** Per-series Euribor check outcome, for observability. */
  euriborChecks: Partial<Record<CheckedSymbol, EuriborCheckStatus>>;
  /** Symbols whose rate row was written/refreshed for the month. */
  written: string[];
  /**
   * Why the month stopped early, when it did. `not-published` is a month whose announcement is not
   * found yet before {@link ANNOUNCEMENT_OVERDUE_DAY}; `announcement-missing` one that is overdue
   * and was reported.
   */
  outcome:
    | 'announcement-missing'
    | 'cap-offset-broken'
    | 'completed'
    | 'fetch-failed'
    | 'not-published'
    | 'parse-failed'
    | 'sanity-failed';
}

/** The current month's result, and the earlier months the run filled in. */
export interface CertificadoAforroRateSyncResult extends MonthSyncResult {
  /** Earlier months whose Série F row was missing and were synced this run, oldest first. */
  backfill: (MonthSyncResult & { effectiveMonth: string })[];
}

export interface RateSyncStore {
  findFinancialAssetKey: (symbol: string) => Promise<number | undefined>;
  /** The months, as `YYYY-MM-01`, from `fromMonth` on that hold a live rate row for the asset. */
  /** The live rate row a series holds for a month, if any. */
  findRatePeriod: (financialAssetKey: number, effectiveMonth: string) => Promise<undefined | { baseRateBps: number; source: CertificadoAforroRateSource }>;
  findSyncedMonths: (financialAssetKey: number, fromMonth: string) => Promise<string[]>;
  upsertRatePeriod: (input: { baseRateBps: number; effectiveMonth: string; financialAssetKey: number }) => Promise<void>;
}

// ---------------------------------------------------------------------------
// Page fetches
// ---------------------------------------------------------------------------

/**
 * `null` means the page is not there (404): not published yet, or published elsewhere. Anything
 * else that isn't a 2xx is a genuine failure worth alerting on.
 */
async function fetchAnnouncementPage(url: string, fetchImpl: typeof fetch): Promise<null | string> {
  const response = await fetchImpl(url, { signal: AbortSignal.timeout(IGCP_FETCH_TIMEOUT_MS) });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`IGCP announcement page returned ${response.status}`);
  return response.text();
}

// ---------------------------------------------------------------------------
// Série F: plain-HTML extraction
// ---------------------------------------------------------------------------

const ACCENT_ALTERNATIVES: Record<string, string> = {
  á: '(?:á|a|&aacute;|&#225;)',
  ç: '(?:ç|c|&ccedil;|&#231;)',
  é: '(?:é|e|&eacute;|&#233;)',
  í: '(?:í|i|&iacute;|&#237;)',
  ó: '(?:ó|o|&oacute;|&#243;)',
  õ: '(?:õ|o|&otilde;|&#245;)',
};

const WHITESPACE_PATTERN = '(?:\\s|&nbsp;|&#160;)+';

/** Accented characters may arrive as raw UTF-8 or as HTML entities; accept either. */
function toEntityTolerantPattern(text: string): string {
  return text.replaceAll(/./gu, (character) => ACCENT_ALTERNATIVES[character] ?? character.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`));
}

/**
 * Extracts the Série F new-subscription gross rate, in tenths of a basis point, from the
 * announcement page's fixed sentence. Returns `null` when the sentence isn't present.
 */
export function extractSerieFRateTenthBps(html: string, targetMonth: Date): null | number {
  const monthName = PT_MONTHS[targetMonth.getUTCMonth()] ?? '';
  const pattern = new RegExp(
    [
      toEntityTolerantPattern('Série F,'),
      WHITESPACE_PATTERN,
      'em',
      WHITESPACE_PATTERN,
      toEntityTolerantPattern(monthName),
      WHITESPACE_PATTERN,
      'de',
      WHITESPACE_PATTERN,
      targetMonth.getUTCFullYear(),
      WHITESPACE_PATTERN,
      'foi',
      WHITESPACE_PATTERN,
      'fixada',
      WHITESPACE_PATTERN,
      'em',
      WHITESPACE_PATTERN,
      '(\\d{1,2},\\d{1,4})\\s?%',
    ].join(''),
    'i',
  );

  const match = pattern.exec(html);
  if (!match?.[1]) return null;
  return percentToTenthBps(match[1]);
}

// ---------------------------------------------------------------------------
// Precision helpers
// ---------------------------------------------------------------------------

/** Tenths of a basis point to whole basis points, rounded half-up. */
export function tenthBpsToBps(tenthBps: number): number {
  return Math.round(tenthBps / TENTH_BPS_PER_BPS);
}

function isSaneRateBps(rateBps: number, maxBps: number): boolean {
  return Number.isFinite(rateBps) && rateBps >= SANITY_MIN_BPS && rateBps <= maxBps;
}

function percentToTenthBps(percent: string): null | number {
  const value = Number.parseFloat(percent.replace(',', '.'));
  if (!Number.isFinite(value)) return null;
  return Math.round(value * PERCENT_TO_TENTH_BPS);
}

/** A series' legal base-rate cap, which doubles as the sanity upper bound for its published figure. */
function sanityMaxBpsFor(symbol: string): number {
  return CERTIFICADO_AFORRO_SERIES_CONSTANTS[symbol]?.capBps ?? SANITY_MAX_FALLBACK_BPS;
}

// ---------------------------------------------------------------------------
// IGCP's Euribor figures and the legal formulas
// ---------------------------------------------------------------------------

/** A decimal fraction as IGCP writes it, e.g. `0.024741`; a sign is allowed, Euribor has been negative. */
const EURIBOR_FRACTION_PATTERN = /^(-?)(\d+)(?:\.(\d+))?$/u;
const EFFECTIVE_MONTH_PATTERN = /^\d{4}-(?:0[1-9]|1[0-2])-01$/u;
/** E3 is a fraction (0.024741); tenths of a basis point are its fifth decimal place. */
const FRACTION_DIGITS_PER_TENTH_BPS = 5;

/**
 * E3 as IGCP's JSON writes it (a fraction, `"0.024741"` = 2.4741%) to tenths of a basis point,
 * "arredondado à terceira casa decimal" of the percentage — half away from zero — read digit by
 * digit so no binary floating point touches it: `"0.024741"` -> 2474, `"0.026335"` -> 2634.
 * `null` for anything that is not a plain decimal number.
 */
export function euriborFractionToTenthBps(value: string): null | number {
  const match = EURIBOR_FRACTION_PATTERN.exec(value.trim());
  if (!match) return null;
  const [, sign, whole = '', fraction = ''] = match;
  const digits = fraction.padEnd(FRACTION_DIGITS_PER_TENTH_BPS + 1, '0');
  const kept = Number(`${whole}${digits.slice(0, FRACTION_DIGITS_PER_TENTH_BPS)}`);
  const roundUp = Number(digits[FRACTION_DIGITS_PER_TENTH_BPS]) >= 5 ? 1 : 0;
  const magnitude = kept + roundUp;
  if (!Number.isSafeInteger(magnitude)) return null;
  return sign === '-' && magnitude !== 0 ? -magnitude : magnitude;
}

/** One page of `IGCP_EURIBOR_URL`: the figures it lists, and the address of the next page if any. */
export interface EuriborPage {
  /** E3 in tenths of a basis point, by effective month (`YYYY-MM-01`). */
  figures: Map<string, number>;
  next: string | undefined;
}

/**
 * Reads one page of `IGCP_EURIBOR_URL`. Throws, so the caller treats the endpoint as unavailable,
 * when the body is not the JSON:API document the endpoint answers, or when it lists items but not
 * one readable figure (a changed field name or format, not a month IGCP has yet to publish). A month
 * listed twice with different figures is left out: which one IGCP used cannot be told, and checking
 * against the wrong one would withhold a right rate.
 */
export function parseEuriborPage(body: string): EuriborPage {
  const document: unknown = JSON.parse(body);
  const { data, links } = (document ?? {}) as { data?: unknown; links?: { next?: unknown } };
  if (!Array.isArray(data)) throw new TypeError('IGCP Euribor response has no data list');

  const figures = new Map<string, number>();
  const conflicting = new Set<string>();
  for (const item of data as (null | { attributes?: { field_e3?: unknown; field_month?: unknown } })[]) {
    const month = item?.attributes?.field_month;
    const e3 = item?.attributes?.field_e3;
    if (typeof month !== 'string' || !EFFECTIVE_MONTH_PATTERN.test(month) || typeof e3 !== 'string') continue;
    const e3TenthBps = euriborFractionToTenthBps(e3);
    if (e3TenthBps === null) continue;
    const known = figures.get(month);
    if (known !== undefined && known !== e3TenthBps) conflicting.add(month);
    figures.set(month, e3TenthBps);
  }
  if (data.length > 0 && figures.size === 0) throw new TypeError(`IGCP Euribor response lists ${data.length} items but no readable figure`);
  for (const month of conflicting) {
    logger.warn({ effectiveMonth: month }, 'IGCP Euribor figures list a month twice with different values; not checking it');
    figures.delete(month);
  }

  // JSON:API writes a link as a string or as `{ href }`.
  const nextLink = links?.next;
  const next = typeof nextLink === 'string' ? nextLink : (nextLink as undefined | { href?: unknown })?.href;
  return { figures, next: typeof next === 'string' && next.length > 0 ? next : undefined };
}

/** The base rate a series' formula gives for the month's E3, in tenths of a basis point. */
export function expectedBaseRateTenthBps(symbol: CheckedSymbol, e3TenthBps: number): number {
  const { capTenthBps, floorTenthBps, marginTenthBps } = BASE_RATE_FORMULAS[symbol];
  return Math.min(capTenthBps, Math.max(floorTenthBps, e3TenthBps + marginTenthBps));
}

/** What a run learnt from IGCP's Euribor figures. */
interface EuriborLookup {
  figures: Map<string, number>;
  /**
   * Wanted months left unread: missing from the pages read while a further page remained. They
   * count as `unavailable`, not `no-figure`, since the figure may well be published.
   */
  unread: Set<string>;
}

function reportEuriborUnavailable(reason: string, extra: Record<string, unknown> = {}) {
  const message = "IGCP's Euribor figures could not be read — writing the scraped rates without the Euribor check";
  // One Sentry issue however many runs it lasts: a check that silently stopped running is worth
  // knowing about, but not as a new alert every day.
  Sentry.captureMessage(message, {
    extra: { reason, url: IGCP_EURIBOR_URL, ...extra },
    fingerprint: [JOB_NAME, 'euribor-unavailable'],
    level: 'warning',
    tags: { job: JOB_NAME, stage: 'euribor-unavailable' },
  });
  logger.warn({ reason, url: IGCP_EURIBOR_URL, ...extra }, message);
}

/**
 * Reads IGCP's Euribor figures at most once a run, however many months need them, and only when a
 * month gets as far as the check. Pages are followed through `links.next`, up to
 * {@link EURIBOR_MAX_PAGES}, until every wanted month from {@link EURIBOR_FIRST_MONTH} on is found.
 * `null` when the figures cannot be read at all. Either failure is warned about once, here, and
 * the months it leaves without a figure are written unchecked.
 */
function createEuriborReader(fetchImpl: typeof fetch, wantedMonths: readonly string[]): () => Promise<EuriborLookup | null> {
  const wanted = wantedMonths.filter((month) => month >= EURIBOR_FIRST_MONTH);
  let lookup: Promise<EuriborLookup | null> | undefined;
  return () => {
    lookup ??= (async () => {
      const figures = new Map<string, number>();
      const conflicting = new Set<string>();
      let url: string | undefined = IGCP_EURIBOR_URL;
      try {
        for (let page = 0; url !== undefined && page < EURIBOR_MAX_PAGES; page += 1) {
          // Only IGCP's own pages: a `next` link elsewhere is not followed.
          if (new URL(url).origin !== IGCP_ORIGIN) throw new Error(`IGCP Euribor next page is on another site: ${url}`);
          const response = await fetchImpl(url, { signal: AbortSignal.timeout(IGCP_FETCH_TIMEOUT_MS) });
          if (!response.ok) throw new Error(`IGCP Euribor figures returned ${response.status}`);
          const { figures: pageFigures, next } = parseEuriborPage(await response.text());
          for (const [month, e3] of pageFigures) {
            if (conflicting.has(month)) continue;
            const known = figures.get(month);
            if (known === undefined) figures.set(month, e3);
            else if (known !== e3) {
              logger.warn({ effectiveMonth: month }, 'IGCP Euribor figures list a month twice with different values; not checking it');
              conflicting.add(month);
              figures.delete(month);
            }
          }
          url = next;
          if (wanted.every((month) => figures.has(month))) break;
        }
      } catch (error) {
        reportEuriborUnavailable(error instanceof Error ? error.message : String(error));
        return null;
      }

      const unread = new Set(url === undefined ? [] : wanted.filter((month) => !figures.has(month)));
      if (unread.size > 0) {
        reportEuriborUnavailable(`needed months are not on the first ${EURIBOR_MAX_PAGES} pages`, { months: [...unread] });
      }
      return { figures, unread };
    })();
    return lookup;
  };
}

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------

/**
 * Conditional upsert: a hand-entered `MANUAL_OVERRIDE` row always wins over a later scrape (the
 * `where` on a Postgres `DO UPDATE` filters on the *existing* row). `deleted_at` is cleared so a
 * soft-deleted month can be re-ingested rather than blocking the unique key forever.
 */
export function buildRateUpsertQuery(
  db: Kysely<SqlDatabase>,
  input: { baseRateBps: number; effectiveMonth: string; financialAssetKey: number },
  now: Date,
) {
  return db
    .insertInto('certificado_aforro_rate_period')
    .values({
      base_rate_bps: input.baseRateBps,
      created_at: now,
      effective_month: input.effectiveMonth,
      financial_asset_key: input.financialAssetKey,
      source: RATE_SOURCE_SCRAPED,
      updated_at: now,
    })
    .onConflict((conflict) =>
      conflict
        .columns(['financial_asset_key', 'effective_month'])
        .doUpdateSet({ base_rate_bps: input.baseRateBps, deleted_at: null, source: RATE_SOURCE_SCRAPED, updated_at: now })
        .where('certificado_aforro_rate_period.source', '!=', 'MANUAL_OVERRIDE'));
}

export function createRateSyncStore(db: Kysely<SqlDatabase>, now: () => Date = () => new Date()): RateSyncStore {
  return {
    findFinancialAssetKey: async (symbol) => {
      const row = await db
        .selectFrom('financial_asset')
        .select('financial_asset_key')
        .where('symbol', '=', symbol)
        .where('deleted_at', 'is', null)
        .limit(1)
        .executeTakeFirst();
      return row?.financial_asset_key as number | undefined;
    },
    findRatePeriod: async (financialAssetKey, effectiveMonth) => {
      // Rate periods are reference data shared by every household: no tenant to scope by.
      const row = await db
        .selectFrom('certificado_aforro_rate_period')
        .select(['base_rate_bps', 'source'])
        .where('financial_asset_key', '=', financialAssetKey)
        .where('effective_month', '=', effectiveMonth)
        .where('deleted_at', 'is', null)
        .limit(1)
        .executeTakeFirst();
      return row === undefined ? undefined : { baseRateBps: Number(row.base_rate_bps), source: row.source as CertificadoAforroRateSource };
    },
    findSyncedMonths: async (financialAssetKey, fromMonth) => {
      // Rate periods are reference data shared by every household: no tenant to scope by.
      const rows = await db
        .selectFrom('certificado_aforro_rate_period')
        .select(sql<string>`to_char(effective_month, 'YYYY-MM-DD')`.as('effective_month'))
        .where('financial_asset_key', '=', financialAssetKey)
        .where('effective_month', '>=', fromMonth)
        .where('deleted_at', 'is', null)
        .execute();
      return rows.map((row) => row.effective_month);
    },
    upsertRatePeriod: async (input) => {
      await buildRateUpsertQuery(db, input, now()).execute();
    },
  };
}

// ---------------------------------------------------------------------------
// Handler
// ---------------------------------------------------------------------------

/**
 * The D/E offset derivation stays exact under capping only because the cap gap and the formula
 * gap are the same 100bps (`min(x, 250) + 100 === min(x + 100, 350)`). That is a real property of
 * the Portarias, not a coincidence of our constants — but nothing stops a future edit to
 * `CERTIFICADO_AFORRO_SERIES_CONSTANTS` from breaking it silently, so assert it at run time.
 */
export function assertCapOffsetIdentity(): { ok: boolean; reason?: string } {
  const serieFCapBps = CERTIFICADO_AFORRO_SERIES_CONSTANTS[SERIE_F_SYMBOL]?.capBps;
  const offsetBps = DE_FORMULA_OFFSET_TENTH_BPS / TENTH_BPS_PER_BPS;

  for (const symbol of DERIVED_SERIES) {
    const capBps = CERTIFICADO_AFORRO_SERIES_CONSTANTS[symbol]?.capBps;
    if (serieFCapBps === undefined || capBps === undefined) {
      return { ok: false, reason: `missing cap constant for ${serieFCapBps === undefined ? SERIE_F_SYMBOL : symbol}` };
    }
    if (capBps - serieFCapBps !== offsetBps) {
      return { ok: false, reason: `${symbol} cap (${capBps}bps) minus ${SERIE_F_SYMBOL} cap (${serieFCapBps}bps) is not the ${offsetBps}bps formula offset` };
    }
  }

  return { ok: true };
}

function captureFailure(message: string, stage: string, extra: Record<string, unknown> = {}, symbol?: string) {
  Sentry.captureMessage(message, { extra, tags: { job: JOB_NAME, stage, ...(symbol ? { series: symbol } : {}) } });
  logger.warn({ ...extra, stage, symbol }, message);
}

/** What one month's sync shares with the rest of the run. */
interface MonthSyncContext {
  fetch: typeof fetch;
  /** The announcement page the news listing names for the month, when it names one. */
  listedUrl: string | undefined;
  listingRead: boolean;
  /** Months the Euribor figures did not cover, collected for the run's one warning. */
  monthsWithoutFigure: Set<string>;
  now: Date;
  readEuribor: () => Promise<EuriborLookup | null>;
  store: RateSyncStore;
}

/** The month's E3 in tenths of a basis point, or why there is none to check against. */
function euriborFigureFor(lookup: EuriborLookup | null, effectiveMonth: string): 'no-figure' | 'unavailable' | number {
  if (lookup === null || lookup.unread.has(effectiveMonth)) return 'unavailable';
  return lookup.figures.get(effectiveMonth) ?? 'no-figure';
}

/** Compares the rate about to be written for a series with the series' formula on the month's E3. */
function checkAgainstEuribor(
  symbol: CheckedSymbol,
  rateTenthBps: number,
  e3: 'no-figure' | 'unavailable' | number,
): { expectedTenthBps?: number; status: EuriborCheckStatus } {
  if (typeof e3 !== 'number') return { status: e3 };
  const expectedTenthBps = expectedBaseRateTenthBps(symbol, e3);
  const agrees = Math.abs(rateTenthBps - expectedTenthBps) <= EURIBOR_CHECK_TOLERANCE_TENTH_BPS;
  return { expectedTenthBps, status: agrees ? 'agreed' : 'disagreed' };
}

/**
 * Alerts on a rate the Euribor check withheld, through the `cross-check-mismatch` stage the retired
 * PDF check used, so existing alert routing still applies. Fingerprinted on the series and month,
 * like a missing announcement: the daily runs that re-read the same wrong figure fold into one
 * issue. When the month already holds a row the sync wrote earlier without the check, the alert
 * says so and gives its value; that row is left as it is, for a person to judge.
 */
async function reportDisagreement(
  store: RateSyncStore,
  symbol: CheckedSymbol,
  effectiveMonth: string,
  extra: Record<string, unknown>,
): Promise<void> {
  let stored: Awaited<ReturnType<RateSyncStore['findRatePeriod']>>;
  try {
    const financialAssetKey = await store.findFinancialAssetKey(symbol);
    if (financialAssetKey !== undefined) stored = await store.findRatePeriod(financialAssetKey, effectiveMonth);
  } catch (error) {
    logger.warn({ effectiveMonth, error, symbol }, 'Certificado de Aforro stored rate could not be read for the disagreement alert');
  }

  const unchecked = stored !== undefined && stored.source !== CertificadoAforroRateSource.MANUAL_OVERRIDE;
  const message = `Certificado de Aforro rate disagrees with IGCP's Euribor figure for ${symbol} — not written${
    unchecked ? `; the ${stored?.baseRateBps}bps row already stored for ${effectiveMonth} was written without this check and is left as it is` : ''
  }`;
  const context = { ...extra, effectiveMonth, storedRateBps: stored?.baseRateBps, storedSource: stored?.source };
  Sentry.captureMessage(message, {
    extra: context,
    fingerprint: [JOB_NAME, 'cross-check-mismatch', symbol, effectiveMonth],
    level: 'warning',
    tags: { job: JOB_NAME, series: symbol, stage: 'cross-check-mismatch' },
  });
  logger.warn({ ...context, stage: 'cross-check-mismatch', symbol }, message);
}

async function writeRate(store: RateSyncStore, symbol: string, effectiveMonth: string, baseRateBps: number): Promise<boolean> {
  const financialAssetKey = await store.findFinancialAssetKey(symbol);
  if (financialAssetKey === undefined) {
    captureFailure(`Certificado de Aforro FinancialAsset row missing for ${symbol}`, 'lookup', {}, symbol);
    return false;
  }

  await store.upsertRatePeriod({ baseRateBps, effectiveMonth, financialAssetKey });
  logger.info({ baseRateBps, effectiveMonth, source: RATE_SOURCE_SCRAPED, symbol }, 'Certificado de Aforro rate period upserted');
  return true;
}

/**
 * The months a run syncs: the current month first, which is synced on every run (IGCP's figure is
 * re-read daily, so a corrected announcement is picked up), then, oldest first, the
 * {@link BACKFILL_MONTHS} before it whose Série F row is missing. The current month goes first so a
 * long backfill that runs into the queue's expiry never costs it. Série F is the one series written
 * straight from the announcement, so a month without it never synced; a month with it is left
 * alone even when a D/E row was withheld, as it would have been on the day.
 */
async function monthsToSync(store: RateSyncStore, currentMonth: Date): Promise<Date[]> {
  const earlier = Array.from(
    { length: BACKFILL_MONTHS },
    (_, index) => new Date(Date.UTC(currentMonth.getUTCFullYear(), currentMonth.getUTCMonth() - BACKFILL_MONTHS + index, 1)),
  );
  try {
    const serieFKey = await store.findFinancialAssetKey(SERIE_F_SYMBOL);
    // No Série F asset: the current month's run alerts on it; a backfill would only repeat that.
    if (serieFKey === undefined) return [currentMonth];
    const synced = new Set(await store.findSyncedMonths(serieFKey, toEffectiveMonth(earlier[0] ?? currentMonth)));
    return [currentMonth, ...earlier.filter((month) => !synced.has(toEffectiveMonth(month)))];
  } catch (error) {
    Sentry.captureException(error, { tags: { job: JOB_NAME, stage: 'backfill-lookup' } });
    logger.error({ error }, 'Certificado de Aforro synced months could not be read — syncing the current month only');
    return [currentMonth];
  }
}

/**
 * An announcement that cannot be found from the {@link ANNOUNCEMENT_OVERDUE_DAY} of its month on
 * is reported as a Sentry warning fingerprinted on the month: the daily runs that keep missing it
 * fold into one issue per month, which alerts once, instead of nothing (what happened to October
 * 2026) or a new alert every day. Earlier months are overdue by definition.
 */
function isAnnouncementOverdue(targetMonth: Date, now: Date): boolean {
  return now.getTime() >= Date.UTC(targetMonth.getUTCFullYear(), targetMonth.getUTCMonth(), ANNOUNCEMENT_OVERDUE_DAY);
}

function reportMissingAnnouncement(effectiveMonth: string, extra: Record<string, unknown>) {
  const message = `Certificado de Aforro rate announcement for ${effectiveMonth} not found on IGCP`;
  Sentry.captureMessage(message, {
    extra: { effectiveMonth, ...extra },
    fingerprint: [JOB_NAME, 'announcement-missing', effectiveMonth],
    level: 'warning',
    tags: { job: JOB_NAME, stage: 'announcement-missing' },
  });
  logger.warn({ effectiveMonth, ...extra }, message);
}

/**
 * A month from {@link EURIBOR_FIRST_MONTH} on whose Euribor figure is still missing from the
 * {@link ANNOUNCEMENT_OVERDUE_DAY} of the month on: IGCP publishes it with the announcement, so its
 * absence means the feed has a gap or stopped, and the month's rates go unchecked. One Sentry
 * warning per month, however many daily runs see it.
 */
function reportMissingEuriborFigure(effectiveMonth: string) {
  const message = `IGCP's Euribor figures have no figure for ${effectiveMonth} — its rates were written without the Euribor check`;
  Sentry.captureMessage(message, {
    extra: { effectiveMonth, url: IGCP_EURIBOR_URL },
    fingerprint: [JOB_NAME, 'euribor-no-figure', effectiveMonth],
    level: 'warning',
    tags: { job: JOB_NAME, stage: 'euribor-no-figure' },
  });
}

/** Syncs one month's rates from that month's official announcement. */
async function syncMonth(targetMonth: Date, context: MonthSyncContext): Promise<MonthSyncResult> {
  const { store } = context;
  const effectiveMonth = toEffectiveMonth(targetMonth);
  const written: string[] = [];
  const euriborChecks: MonthSyncResult['euriborChecks'] = {};
  const builtUrl = buildAnnouncementUrl(targetMonth);
  // The listing's address first; when it is gone (404), the built one, once.
  const candidateUrls = context.listedUrl && context.listedUrl !== builtUrl ? [context.listedUrl, builtUrl] : [builtUrl];
  let announcementUrl = builtUrl;

  let html: null | string = null;
  try {
    for (const url of candidateUrls) {
      announcementUrl = url;
      html = await fetchAnnouncementPage(url, context.fetch);
      if (html !== null) break;
    }
  } catch (error) {
    Sentry.captureException(error, { tags: { job: JOB_NAME, stage: 'fetch-page' } });
    logger.error({ announcementUrl, effectiveMonth, error }, 'Certificado de Aforro announcement page fetch failed');
    return { euriborChecks, outcome: 'fetch-failed', written };
  }

  if (html === null) {
    const searched = { listingRead: context.listingRead, listingUrl: IGCP_NEWS_LISTING_URL, triedUrls: candidateUrls };
    if (isAnnouncementOverdue(targetMonth, context.now)) {
      reportMissingAnnouncement(effectiveMonth, searched);
      return { euriborChecks, outcome: 'announcement-missing', written };
    }
    logger.info({ effectiveMonth, ...searched }, 'Certificado de Aforro announcement page not published yet — skipping');
    return { euriborChecks, outcome: 'not-published', written };
  }

  // The page's own heading must name this month. Its body cannot be trusted for that: November
  // 2026's says "em novembro de 2025 foi fixada em 2,500%", which would read as November 2025's rate.
  const pageMonth = announcementPageMonth(html);
  if (pageMonth !== null && pageMonth !== effectiveMonth) {
    captureFailure(
      'Certificado de Aforro announcement page names another month — nothing written',
      'wrong-announcement',
      { effectiveMonth, pageMonth, url: announcementUrl },
      SERIE_F_SYMBOL,
    );
    return { euriborChecks, outcome: 'parse-failed', written };
  }

  const baseRateTenthBps = extractSerieFRateTenthBps(html, targetMonth);
  if (baseRateTenthBps === null) {
    captureFailure(
      'Certificado de Aforro Série F rate sentence not found on a published announcement page',
      'parse-serie-f',
      { effectiveMonth, url: announcementUrl },
      SERIE_F_SYMBOL,
    );
    return { euriborChecks, outcome: 'parse-failed', written };
  }

  const baseRateBps = tenthBpsToBps(baseRateTenthBps);
  if (!isSaneRateBps(baseRateBps, sanityMaxBpsFor(SERIE_F_SYMBOL))) {
    captureFailure(
      `Certificado de Aforro rate sanity check failed for ${SERIE_F_SYMBOL}`,
      'sanity-check',
      { baseRateBps, effectiveMonth, maxBps: sanityMaxBpsFor(SERIE_F_SYMBOL) },
      SERIE_F_SYMBOL,
    );
    return { euriborChecks, outcome: 'sanity-failed', written };
  }

  const e3 = euriborFigureFor(await context.readEuribor(), effectiveMonth);
  if (e3 === 'no-figure') context.monthsWithoutFigure.add(effectiveMonth);
  const checkContext = { announcementUrl, effectiveMonth };

  /** Checks a series' rate against the Euribor figure and writes it unless they disagree. */
  const checkAndWrite = async (symbol: CheckedSymbol, rateTenthBps: number) => {
    const { expectedTenthBps, status } = checkAgainstEuribor(symbol, rateTenthBps, e3);
    euriborChecks[symbol] = status;
    if (status === 'disagreed') {
      await reportDisagreement(store, symbol, effectiveMonth, {
        announcementUrl,
        e3Percent: typeof e3 === 'number' ? e3 / PERCENT_TO_TENTH_BPS : undefined,
        euriborUrl: IGCP_EURIBOR_URL,
        expectedPercent: expectedTenthBps === undefined ? undefined : expectedTenthBps / PERCENT_TO_TENTH_BPS,
        scrapedPercent: rateTenthBps / PERCENT_TO_TENTH_BPS,
      });
      return;
    }
    try {
      if (await writeRate(store, symbol, effectiveMonth, tenthBpsToBps(rateTenthBps))) written.push(symbol);
    } catch (error) {
      Sentry.captureException(error, { tags: { job: JOB_NAME, series: symbol, stage: 'upsert' } });
      logger.error({ ...checkContext, error, symbol }, 'Certificado de Aforro rate upsert failed');
    }
  };

  await checkAndWrite(SERIE_F_SYMBOL, baseRateTenthBps);

  // Séries D/E's formula is `E3 + 1.00pp` where F's is `E3` alone, so their base rate is F's
  // published figure plus 100bps. This stays exact even when F's figure is pinned at F's own 2.50%
  // cap, because the caps differ by the same 100bps — see the module docblock.
  const capOffset = assertCapOffsetIdentity();
  if (!capOffset.ok) {
    captureFailure(
      'Certificado de Aforro cap-offset identity no longer holds — cannot derive Séries D/E from Série F',
      'cap-offset-broken',
      { effectiveMonth, reason: capOffset.reason },
    );
    return { euriborChecks, outcome: 'cap-offset-broken', written };
  }

  const derivedRateTenthBps = baseRateTenthBps + DE_FORMULA_OFFSET_TENTH_BPS;
  const derivedRateBps = tenthBpsToBps(derivedRateTenthBps);
  const derivedMaxBps = Math.min(...DERIVED_SERIES.map((symbol) => sanityMaxBpsFor(symbol)));
  if (!isSaneRateBps(derivedRateBps, derivedMaxBps)) {
    captureFailure(
      'Certificado de Aforro derived Séries D/E rate failed the sanity check',
      'sanity-check',
      { derivedRateBps, effectiveMonth, maxBps: derivedMaxBps },
    );
    return { euriborChecks, outcome: 'sanity-failed', written };
  }

  for (const symbol of DERIVED_SERIES) await checkAndWrite(symbol, derivedRateTenthBps);

  return { euriborChecks, outcome: 'completed', written };
}

export const handleCertificadoAforroRateSyncAutoJob = async (
  _job: Job<Record<string, never>>,
  deps: CertificadoAforroRateSyncDeps = {},
): Promise<CertificadoAforroRateSyncResult> => {
  const now = deps.now?.() ?? new Date();
  const currentMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const fetchImpl = deps.fetch ?? fetch;
  const store = deps.store ?? createRateSyncStore(sqlQuery(DI.em), () => now);

  const months = await monthsToSync(store, currentMonth);
  const { found, listingRead } = await findAnnouncementUrls(months.map(toEffectiveMonth), fetchImpl);
  const context = {
    fetch: fetchImpl,
    listingRead,
    monthsWithoutFigure: new Set<string>(),
    now,
    readEuribor: createEuriborReader(fetchImpl, months.map(toEffectiveMonth)),
    store,
  };

  const backfill: CertificadoAforroRateSyncResult['backfill'] = [];
  let current: MonthSyncResult = { euriborChecks: {}, outcome: 'not-published', written: [] };
  for (const month of months) {
    const effectiveMonth = toEffectiveMonth(month);
    const result = await syncMonth(month, { ...context, listedUrl: found.get(effectiveMonth) });
    if (month === currentMonth) current = result;
    else backfill.push({ effectiveMonth, ...result });
  }
  if (backfill.length > 0) {
    logger.info({ backfill: backfill.map(({ effectiveMonth, outcome }) => ({ effectiveMonth, outcome })) }, 'Certificado de Aforro missing months synced');
  }
  if (context.monthsWithoutFigure.size > 0) {
    // IGCP's series starts at March 2026, so an earlier month has no figure by nature: the old,
    // unchecked path, with one warning for the whole run rather than one per month.
    logger.warn(
      { months: [...context.monthsWithoutFigure].toSorted(), url: IGCP_EURIBOR_URL },
      "IGCP's Euribor figures have no figure for these months — their rates were written without the Euribor check",
    );
    for (const month of context.monthsWithoutFigure) {
      if (month >= EURIBOR_FIRST_MONTH && isAnnouncementOverdue(new Date(`${month}T00:00:00Z`), now)) reportMissingEuriborFigure(month);
    }
  }

  return { ...current, backfill };
};
